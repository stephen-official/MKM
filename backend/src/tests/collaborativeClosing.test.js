import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { insertRaw } from "./helpers/fixtures.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { GodownStock } from "../models/FlowModels.js";
import { DeliveryTicket } from "../models/DeliveryTicketModel.js";
import { CollaborativePurchaseOrder } from "../models/CollaborativePurchaseOrderModel.js";
import { Supplier } from "../models/SupplierModel.js";
import { readyToSend } from "./helpers/prices.js";

// "Mark complete" and "cancel after ordering": what has not arrived is closed with a reason, what arrived stays in stock.
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); await syncAllIndexes(); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const kitchenA = await createGodown("Kitchen A");
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  const [rice, dal] = await StockItem.create([
    { name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 50 },
    { name: "Dal", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 80 },
  ]);
  ctx = {
    kitchenA, rice, dal,
    supplier: await Supplier.create({ name: "Sri Lakshmi Traders", nameKey: "sri lakshmi traders", fssaiLicence: "12345678901234" }),
    cookA: await createUser({ role: "user", godownId: kitchenA._id }),
    admin: await createUser({ role: "admin" }),
  };
});

const call = (actor, method, path) => request(app)[method](`/api/procurement/collaborative-purchase-orders${path}`).set("Authorization", `Bearer ${actor.token}`);
const photos = { goods: "https://res.cloudinary.com/x/goods.jpg", label: "/uploads/receipts/label.jpg" };
const stockOf = async (product) => Number((await GodownStock.findOne({ godownId: ctx.kitchenA._id, stockItemId: product._id }).lean())?.qtyBaseUnit || 0);
const lineOf = (body, product) => body.contributions[0].items.find((item) => String(item.stockItemId._id || item.stockItemId) === String(product._id));

/** An order for rice and dal that is approved and placed; the test decides what is sent and received. */
const placed = async () => {
  const order = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 10 }, { stockItemId: ctx.dal._id, qtyBaseUnit: 5 }] })).body;
  await call(ctx.admin, "post", `/${order._id}/approve`).send({});
  await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "ordered", supplierId: ctx.supplier._id });
  return order;
};
const sendRice = async (order) => { await readyToSend(order._id); return call(ctx.admin, "post", `/${order._id}/dispatch`).send({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.rice._id }] }); };
const receiveRice = (order) => call(ctx.cookA, "post", `/${order._id}/receive`).send({ items: [{ stockItemId: ctx.rice._id, photos, expiryDate: "2030-01-31", lotNumber: "B-1", storage: "room" }] });
/** Rice sent and received; the dal was never sent, so it is what is owed. */
const riceArrived = async () => { const order = await placed(); await sendRice(order); assert.equal((await receiveRice(order)).status, 200); return order; };

test("mark complete closes what never arrived, keeps what did, and reads as delivered", async () => {
  const order = await riceArrived();
  const done = await call(ctx.admin, "post", `/${order._id}/complete`).send({ note: "Supplier is out of dal" });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.status, "ordered");
  assert.ok(done.body.completedAt);
  const dal = lineOf(done.body, ctx.dal);
  assert.ok(dal.rejectedAt);
  assert.match(dal.rejectionReason, /completed without this item.*Supplier is out of dal/);
  assert.equal(lineOf(done.body, ctx.rice).rejectedAt, null);
  assert.ok(done.body.contributions[0].deliveredAt, "the kitchen reads as delivered once its remaining lines have arrived");
  assert.equal(await stockOf(ctx.rice), 10, "what arrived stays in stock");
  const actions = done.body.events.map((e) => e.action);
  assert.ok(actions.includes("lines_closed") && actions.includes("completed"));
  // Nothing is left to send or receive, and it cannot be completed or cancelled again.
  await readyToSend(order._id);
  assert.equal((await call(ctx.admin, "post", `/${order._id}/dispatch`).send({})).status, 409);
  assert.equal((await call(ctx.admin, "post", `/${order._id}/complete`).send({})).body.code, "NOT_ORDERED");
  assert.equal((await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "cancelled", reason: "Changed mind" })).body.code, "ALREADY_COMPLETED");
  // The kitchen reads why the dal will not come.
  const kitchen = await call(ctx.cookA, "get", `/${order._id}`);
  assert.match(lineOf(kitchen.body, ctx.dal).rejectionReason, /Supplier is out of dal/);
});

test("mark complete is refused while a line is on the way, while a problem is open, or when nothing is owed", async () => {
  const order = await placed();
  await sendRice(order);
  const onTheWay = await call(ctx.admin, "post", `/${order._id}/complete`).send({});
  assert.equal(onTheWay.status, 409);
  assert.equal(onTheWay.body.code, "LINES_ON_THE_WAY");
  await receiveRice(order);
  await insertRaw(DeliveryTicket, [{ orderId: order._id, orderNo: "X", godownId: ctx.kitchenA._id, stockItemId: ctx.dal._id, orderedQtyBaseUnit: 5, reason: "short", receivedQtyBaseUnit: 2, raisedBy: ctx.cookA.user._id }]);
  assert.equal((await call(ctx.admin, "post", `/${order._id}/complete`).send({})).body.code, "PROBLEMS_OPEN");
  await DeliveryTicket.deleteMany({});
  // Everything sent and received: nothing is owed.
  await readyToSend(order._id);
  await call(ctx.admin, "post", `/${order._id}/dispatch`).send({});
  await call(ctx.cookA, "post", `/${order._id}/receive`).send({ items: [{ stockItemId: ctx.dal._id, photos, expiryDate: "2030-01-31", storage: "room" }] });
  assert.equal((await call(ctx.admin, "post", `/${order._id}/complete`).send({})).body.code, "NOTHING_OWED");
  assert.equal(await CollaborativePurchaseOrder.countDocuments({ completedAt: { $ne: null } }), 0);
});

test("only an admin can complete, and only a placed order", async () => {
  const approved = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 10 }] })).body;
  await call(ctx.admin, "post", `/${approved._id}/approve`).send({});
  assert.equal((await call(ctx.admin, "post", `/${approved._id}/complete`).send({})).body.code, "NOT_ORDERED");
  assert.equal((await call(ctx.cookA, "post", `/${approved._id}/complete`).send({})).status, 403);
  assert.equal((await call(ctx.admin, "post", "/64b64b64b64b64b64b64b64b/complete").send({})).status, 404);
});

test("cancel after ordering closes what has not arrived, with the reason, and keeps received stock", async () => {
  const order = await riceArrived();
  const noReason = await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "cancelled" });
  assert.equal(noReason.body.code, "REASON_REQUIRED");
  const res = await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "cancelled", reason: "Supplier closed" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, "cancelled");
  assert.match(lineOf(res.body, ctx.dal).rejectionReason, /order was cancelled\. Supplier closed/);
  assert.equal(lineOf(res.body, ctx.rice).rejectedAt, null);
  assert.equal(await stockOf(ctx.rice), 10);
  assert.ok(res.body.events.some((e) => e.action === "lines_closed"));
});

test("cancel after ordering is refused for a line on the way or when everything arrived", async () => {
  const order = await placed();
  await sendRice(order);
  assert.equal((await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "cancelled", reason: "x" })).body.code, "LINES_ON_THE_WAY");
  await receiveRice(order);
  await readyToSend(order._id);
  await call(ctx.admin, "post", `/${order._id}/dispatch`).send({});
  await call(ctx.cookA, "post", `/${order._id}/receive`).send({ items: [{ stockItemId: ctx.dal._id, photos, expiryDate: "2030-01-31", storage: "room" }] });
  assert.equal((await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "cancelled", reason: "x" })).body.code, "NOTHING_OWED");
});

test("a cancelled order says which step it was cancelled from, in the list summary and in full (Planning › Rejected)", async () => {
  const rejected = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 4 }] })).body;
  await call(ctx.admin, "patch", `/${rejected._id}/status`).send({ status: "cancelled", reason: "Not needed" });
  const later = await riceArrived();
  await call(ctx.admin, "patch", `/${later._id}/status`).send({ status: "cancelled", reason: "Supplier closed" });
  const list = (await call(ctx.admin, "get", "/").query({ view: "summary", limit: 100 })).body.items;
  const fromOf = (id) => list.find((order) => order._id === String(id))?.cancelledFrom;
  assert.equal(fromOf(rejected._id), "open");
  assert.equal(fromOf(later._id), "ordered");
  assert.equal(list.find((order) => order.status !== "cancelled")?.cancelledFrom, undefined);
  assert.equal((await call(ctx.admin, "get", `/${rejected._id}`)).body.cancelledFrom, "open");
});
