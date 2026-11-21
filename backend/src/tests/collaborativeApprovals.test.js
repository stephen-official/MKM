import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { Supplier } from "../models/SupplierModel.js";
import { CollaborativePurchaseOrder } from "../models/CollaborativePurchaseOrderModel.js";
import { GodownStock } from "../models/FlowModels.js";
import { StockBatch } from "../models/StockBatchModel.js";
import { pricesApproved } from "./helpers/prices.js";

let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); await syncAllIndexes(); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const [kitchenA, kitchenB] = await Promise.all([createGodown("Kitchen A"), createGodown("Kitchen B")]);
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  const [rice, dal, oil] = await StockItem.create([
    { name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 50 },
    { name: "Dal", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 80 },
    { name: "Oil", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 150 },
  ]);
  ctx = {
    kitchenA, kitchenB, rice, dal, oil,
    supplier: await Supplier.create({ name: "Sri Lakshmi Traders", nameKey: "sri lakshmi traders", fssaiLicence: "12345678901234" }),
    cookA: await createUser({ role: "user", godownId: kitchenA._id }),
    cookB: await createUser({ role: "user", godownId: kitchenB._id }),
    admin: await createUser({ role: "admin" }),
  };
  // Kitchen A asks for 10 kg rice; Kitchen B joins with 5 kg rice.
  ctx.order = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [line(ctx.rice, 10)] })).body;
  await call(ctx.cookB, "post", `/${ctx.order._id}/contributions`).send({ items: [line(ctx.rice, 5)] });
});

const call = (actor, method, path) => request(app)[method](`/api/procurement/collaborative-purchase-orders${path}`).set("Authorization", `Bearer ${actor.token}`);
const line = (product, qtyBaseUnit) => ({ stockItemId: product._id, qtyBaseUnit });
const approve = (body = {}) => call(ctx.admin, "post", `/${ctx.order._id}/approve`).send(body);
const editA = (items) => call(ctx.cookA, "put", `/${ctx.order._id}/contributions/me`).send({ items });
const share = (body, kitchen) => body.contributions.find((c) => String(c.godownId._id) === String(kitchen._id));

test("an approved line is locked but the rest of the kitchen's share stays editable", async () => {
  const res = await approve({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.rice._id }] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(share(res.body, ctx.kitchenA).items[0].approvedAt);
  assert.equal(share(res.body, ctx.kitchenA).approvedAt, null);
  assert.equal(res.body.status, "open");

  for (const items of [[line(ctx.rice, 12)], [line(ctx.dal, 3)], [line(ctx.rice, 10), line(ctx.rice, 2)]]) {
    const refused = await editA(items);
    assert.equal(refused.status, 409, JSON.stringify(items));
    assert.equal(refused.body.code, "LINE_APPROVED");
  }
  const added = await editA([line(ctx.rice, 10), line(ctx.dal, 3)]);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const mine = share(added.body, ctx.kitchenA);
  assert.ok(mine.items.find((item) => item.stockItemId.name === "Rice").approvedAt, "approval kept after the edit");
  assert.equal(mine.items.find((item) => item.stockItemId.name === "Dal").approvedAt, null);

  assert.equal((await call(ctx.cookB, "put", `/${ctx.order._id}/contributions/me`).send({ items: [line(ctx.rice, 8)] })).status, 200);
});

test("a fully approved share is locked while other kitchens carry on", async () => {
  const res = await approve({ godownId: ctx.kitchenA._id });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(share(res.body, ctx.kitchenA).approvedAt);
  assert.ok(share(res.body, ctx.kitchenA).items.every((item) => item.approvedAt));

  const refused = await editA([line(ctx.rice, 10), line(ctx.dal, 1)]);
  assert.equal(refused.body.code, "SHARE_APPROVED");
  assert.equal((await call(ctx.cookB, "put", `/${ctx.order._id}/contributions/me`).send({ items: [line(ctx.rice, 6)] })).status, 200);
});

test("approve all approves every share and closes the order to everyone", async () => {
  const res = await approve();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, "approved");
  assert.ok(res.body.contributions.every((c) => c.approvedAt && c.items.every((item) => item.approvedAt)));

  const kitchenC = await createGodown("Kitchen C");
  const cookC = await createUser({ role: "user", godownId: kitchenC._id });
  assert.equal((await call(cookC, "post", `/${ctx.order._id}/contributions`).send({ items: [line(ctx.oil, 1)] })).body.code, "ORDER_CLOSED");
  assert.equal((await editA([line(ctx.rice, 10)])).body.code, "ORDER_CLOSED");
  assert.equal((await call(ctx.cookB, "delete", `/${ctx.order._id}/contributions/me`)).body.code, "ORDER_CLOSED");
});

test("a kitchen with an approved line cannot leave the order", async () => {
  await approve({ godownId: ctx.kitchenB._id, items: [{ stockItemId: ctx.rice._id }] });
  const res = await call(ctx.cookB, "delete", `/${ctx.order._id}/contributions/me`);
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "LINE_APPROVED");
});

test("only admins approve, and only lines and kitchens that are on the order", async () => {
  assert.equal((await call(ctx.cookA, "post", `/${ctx.order._id}/approve`).send({})).status, 403);
  const kitchenC = await createGodown("Kitchen C");
  assert.equal((await approve({ godownId: kitchenC._id })).status, 404);
  assert.equal((await approve({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.dal._id }] })).status, 404);
  assert.equal((await approve({ godownId: "not-an-id" })).status, 400);
});

test("approving an already decided line or kitchen does not add false history", async () => {
  const pick = { stockItemId: ctx.rice._id };
  assert.equal((await approve({ godownId: ctx.kitchenA._id, items: [pick] })).status, 200);

  const repeatedLine = await approve({ godownId: ctx.kitchenA._id, items: [pick] });
  assert.equal(repeatedLine.status, 409);
  assert.equal(repeatedLine.body.code, "LINE_APPROVED");

  assert.equal((await approve({ godownId: ctx.kitchenB._id })).status, 200);
  const repeatedShare = await approve({ godownId: ctx.kitchenB._id });
  assert.equal(repeatedShare.status, 409);
  assert.equal(repeatedShare.body.code, "SHARE_APPROVED");

  const saved = await CollaborativePurchaseOrder.findById(ctx.order._id).lean();
  assert.equal(saved.events.filter((event) => event.action === "approved").length, 2);
});

test("the loose line can be approved after the same product's pack line was approved", async () => {
  const atta = await StockItem.create({ name: "Atta", stockGroupId: ctx.rice.stockGroupId, unitId: ctx.rice.unitId, pricePerUnit: 40, soldInPacks: true, packs: [{ name: "10 kg bag", size: 10, price: 380 }] });
  const bag = atta.packs[0];
  const bagLine = { stockItemId: atta._id, qtyBaseUnit: 10, packId: bag._id, packName: bag.name, packSize: 10, packQuantity: 1 };
  assert.equal((await editA([line(ctx.rice, 10), line(atta, 2), bagLine])).status, 200);
  assert.equal((await approve({ godownId: ctx.kitchenA._id, items: [{ stockItemId: atta._id, packId: bag._id }] })).status, 200);

  // Naming the product alone (no packId) still covers every line of it; already-approved ones are skipped.
  const res = await approve({ godownId: ctx.kitchenA._id, items: [{ stockItemId: atta._id }] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const attaLines = share(res.body, ctx.kitchenA).items.filter((item) => item.stockItemId.name === "Atta");
  assert.equal(attaLines.length, 2);
  assert.ok(attaLines.every((item) => item.approvedAt), "both Atta lines approved");
});

test("ordering needs approval first, and finished orders cannot be approved", async () => {
  await call(ctx.admin, "patch", `/${ctx.order._id}/status`).send({ status: "closed" });
  assert.equal((await call(ctx.admin, "patch", `/${ctx.order._id}/status`).send({ status: "ordered" })).status, 409);
  assert.equal((await call(ctx.admin, "patch", `/${ctx.order._id}/status`).send({ status: "approved" })).status, 409);
  assert.equal((await approve()).body.status, "approved");
  const noSupplier = await call(ctx.admin, "patch", `/${ctx.order._id}/status`).send({ status: "ordered" });
  assert.equal(noSupplier.status, 400);
  assert.equal(noSupplier.body.code, "SUPPLIER_REQUIRED");
  assert.equal((await call(ctx.admin, "patch", `/${ctx.order._id}/status`).send({ status: "ordered", supplierId: ctx.supplier._id })).body.status, "ordered");
  const again = await approve();
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "ORDER_CLOSED");
});

test("an edit based on an older copy of the order cannot wipe out an approval", async () => {
  const stale = await CollaborativePurchaseOrder.findById(ctx.order._id);
  await approve({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.rice._id }] });
  stale.contributions[0].items[0].qtyBaseUnit = 99;
  await assert.rejects(stale.save(), { name: "VersionError" });
  const fresh = await CollaborativePurchaseOrder.findById(ctx.order._id).lean();
  assert.equal(fresh.contributions[0].items[0].qtyBaseUnit, 10);
  assert.ok(fresh.contributions[0].items[0].approvedAt);
});

const dispatch = async (godownId, actor = ctx.admin) => { await pricesApproved(ctx.order._id); return call(actor, "post", `/${ctx.order._id}/dispatch`).send({ godownId }); };
const placeOrder = async () => {
  await approve();
  await call(ctx.admin, "patch", `/${ctx.order._id}/status`).send({ status: "ordered", supplierId: ctx.supplier._id });
};

test("each kitchen's share is dispatched separately once the order is placed", async () => {
  await placeOrder();
  const res = await dispatch(ctx.kitchenA._id);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(share(res.body, ctx.kitchenA).dispatchedAt);
  assert.equal(share(res.body, ctx.kitchenB).dispatchedAt, null);
  assert.equal(res.body.status, "ordered");

  const again = await dispatch(ctx.kitchenA._id);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "ALREADY_DISPATCHED");
  assert.equal((await dispatch(ctx.kitchenB._id)).status, 200);
});

test("dispatch needs a placed order, an admin and a kitchen on the order", async () => {
  await approve();
  const early = await dispatch(ctx.kitchenA._id);
  assert.equal(early.status, 409);
  assert.equal(early.body.code, "NOT_ORDERED");
  await call(ctx.admin, "patch", `/${ctx.order._id}/status`).send({ status: "ordered", supplierId: ctx.supplier._id });
  assert.equal((await dispatch(ctx.kitchenA._id, ctx.cookA)).status, 403);
  assert.equal((await dispatch((await createGodown("Kitchen C"))._id)).status, 404);
  assert.equal((await dispatch("nope")).status, 400);
});

// Receiving details for every product in the tests; entries for products not on the way are ignored.
const receipt = () => ({ items: [ctx.rice, ctx.dal, ctx.oil].filter(Boolean).map((product) => ({
  stockItemId: product._id, expiryDate: "2030-01-01", photos: { goods: "/uploads/receipts/g.jpg", label: "/uploads/receipts/l.jpg" },
})) });
const receive = (actor = ctx.cookA) => call(actor, "post", `/${ctx.order._id}/receive`).send(receipt());
const stockOf = async (kitchen, product) => Number((await GodownStock.findOne({ godownId: kitchen._id, stockItemId: product._id }).lean())?.qtyBaseUnit || 0);

test("all received adds the kitchen's share to its stock and marks it delivered", async () => {
  await placeOrder();
  await dispatch(ctx.kitchenA._id);
  const res = await receive();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(share(res.body, ctx.kitchenA).deliveredAt);
  assert.equal(await stockOf(ctx.kitchenA, ctx.rice), 10);
  assert.equal(await stockOf(ctx.kitchenB, ctx.rice), 0, "only Kitchen A's share arrives");
  const batch = await StockBatch.findOne({ godownId: ctx.kitchenA._id, stockItemId: ctx.rice._id }).lean();
  assert.equal(batch.sourceType, "collaborative_order");
  assert.equal(String(batch.sourceId), String(ctx.order._id));
  assert.equal(batch.remainingQtyBaseUnit, 10);

  const twice = await receive();
  assert.equal(twice.status, 409);
  assert.equal(twice.body.code, "ALREADY_DELIVERED");
  assert.equal(await stockOf(ctx.kitchenA, ctx.rice), 10, "receiving twice never adds stock twice");
});

test("a kitchen can only receive its own share once it has been dispatched", async () => {
  await placeOrder();
  const early = await receive();
  assert.equal(early.status, 409);
  assert.equal(early.body.code, "NOT_DISPATCHED");
  assert.equal((await receive(ctx.admin)).status, 403);
  const kitchenC = await createGodown("Kitchen C");
  assert.equal((await receive(await createUser({ role: "user", godownId: kitchenC._id }))).status, 404);
  assert.equal(await stockOf(ctx.kitchenA, ctx.rice), 0);
});

test("the product ledger shows the received share and still adds up", async () => {
  await placeOrder();
  await dispatch(ctx.kitchenA._id);
  await receive();
  const ledger = await request(app).get(`/api/product-ledger/${ctx.rice._id}`).query({ godownId: String(ctx.kitchenA._id) })
    .set("Authorization", `Bearer ${ctx.admin.token}`);
  assert.equal(ledger.status, 200, JSON.stringify(ledger.body));
  assert.equal(ledger.body.currentStock, 10);
  assert.equal(ledger.body.openingStock, 0);
  assert.deepEqual(ledger.body.ledger.map((row) => [row.type, row.qtyIn, row.balance]), [["RECEIVED", 10, 10]]);
});

test("the product ledger Excel download includes the received share", async () => {
  const ExcelJS = (await import("exceljs")).default;
  await placeOrder();
  await dispatch(ctx.kitchenA._id);
  await receive();
  const res = await request(app).get(`/api/product-ledger/${ctx.rice._id}/export/excel`).query({ godownId: String(ctx.kitchenA._id) })
    .set("Authorization", `Bearer ${ctx.admin.token}`).buffer(true).parse((stream, done) => {
      const chunks = [];
      stream.on("data", (chunk) => chunks.push(chunk));
      stream.on("end", () => done(null, Buffer.concat(chunks)));
    });
  assert.equal(res.status, 200);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(res.body);
  const cells = [];
  book.eachSheet((sheet) => sheet.eachRow((row) => cells.push(row.values.filter((value) => value !== undefined && value !== null).map(String))));
  assert.ok(cells.some((row) => row.includes(ctx.order.orderNo) && row.includes("10")), "a row for the received order with 10 in");
});

const dispatchBody = async (body) => { await pricesApproved(ctx.order._id); return call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send(body); };
const lineOf = (body, kitchen, product) => share(body, kitchen).items.find((line) => line.stockItemId.name === product.name);
const riceAndDalOrdered = async () => {
  await editA([line(ctx.rice, 10), line(ctx.dal, 4)]);
  await placeOrder();
};

test("lines can be dispatched separately, and the kitchen receives only what is on the way", async () => {
  await riceAndDalOrdered();
  const riceOnly = await dispatchBody({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.rice._id }] });
  assert.equal(riceOnly.status, 200, JSON.stringify(riceOnly.body));
  assert.ok(lineOf(riceOnly.body, ctx.kitchenA, ctx.rice).dispatchedAt);
  assert.equal(lineOf(riceOnly.body, ctx.kitchenA, ctx.dal).dispatchedAt, null);
  assert.equal(share(riceOnly.body, ctx.kitchenA).dispatchedAt, null, "the share is not fully dispatched yet");

  const first = await receive();
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(await stockOf(ctx.kitchenA, ctx.rice), 10);
  assert.equal(await stockOf(ctx.kitchenA, ctx.dal), 0, "the dal has not come yet");
  assert.ok(lineOf(first.body, ctx.kitchenA, ctx.rice).deliveredAt);
  assert.equal(share(first.body, ctx.kitchenA).deliveredAt, null);
  assert.equal((await receive()).body.code, "NOT_DISPATCHED", "nothing else is on the way");

  const rest = await dispatchBody({ godownId: ctx.kitchenA._id });
  assert.ok(share(rest.body, ctx.kitchenA).dispatchedAt, "every line has now been sent");
  const second = await receive();
  assert.equal(await stockOf(ctx.kitchenA, ctx.dal), 4);
  assert.equal(await stockOf(ctx.kitchenA, ctx.rice), 10, "the rice is not added twice");
  assert.ok(share(second.body, ctx.kitchenA).deliveredAt);
  assert.equal((await receive()).body.code, "ALREADY_DELIVERED");
});

test("dispatch all sends every kitchen's remaining lines", async () => {
  await riceAndDalOrdered();
  await dispatchBody({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.rice._id }] });
  const all = await dispatchBody({});
  assert.equal(all.status, 200, JSON.stringify(all.body));
  assert.ok(all.body.contributions.every((entry) => entry.dispatchedAt && entry.items.every((item) => item.dispatchedAt)));
  assert.equal((await dispatchBody({})).body.code, "ALREADY_DISPATCHED");
});

test("a line is dispatched once and must be on the order", async () => {
  await riceAndDalOrdered();
  await dispatchBody({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.rice._id }] });
  assert.equal((await dispatchBody({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.rice._id }] })).body.code, "ALREADY_DISPATCHED");
  assert.equal((await dispatchBody({ godownId: ctx.kitchenB._id, items: [{ stockItemId: ctx.dal._id }] })).status, 404);
  assert.equal((await dispatchBody({ items: [{ stockItemId: ctx.rice._id }] })).status, 400, "lines need their kitchen");
});

test("the ledger records each line on the day it was received", async () => {
  await riceAndDalOrdered();
  await dispatchBody({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.dal._id }] });
  await receive();
  const ledger = (product) => request(app).get(`/api/product-ledger/${product._id}`).query({ godownId: String(ctx.kitchenA._id) })
    .set("Authorization", `Bearer ${ctx.admin.token}`);
  assert.deepEqual((await ledger(ctx.dal)).body.ledger.map((row) => [row.type, row.qtyIn]), [["RECEIVED", 4]]);
  assert.deepEqual((await ledger(ctx.rice)).body.ledger, [], "rice is not received yet");
});

test("shares dispatched before lines were tracked are still received whole", async () => {
  await placeOrder();
  await CollaborativePurchaseOrder.updateOne(
    { _id: ctx.order._id, "contributions.godownId": ctx.kitchenA._id },
    { $set: { "contributions.$.dispatchedAt": new Date() } },
  );
  const res = await receive();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(await stockOf(ctx.kitchenA, ctx.rice), 10);
  assert.ok(share(res.body, ctx.kitchenA).deliveredAt);
  assert.equal((await dispatchBody({ godownId: ctx.kitchenA._id })).body.code, "ALREADY_DISPATCHED");
});

// A kitchen can order the same product loose and in a pack; packId "base" names the loose line alone (bug fix 2026-11-18).
test("the loose line and the pack line of one product are acted on separately", async () => {
  const atta = await StockItem.create({ name: "Atta", stockGroupId: ctx.rice.stockGroupId, unitId: ctx.rice.unitId, pricePerUnit: 40, soldInPacks: true, packs: [{ name: "10 kg bag", size: 10, price: 380 }] });
  const bag = atta.packs[0];
  const bagLine = { stockItemId: atta._id, qtyBaseUnit: 10, packId: bag._id, packName: bag.name, packSize: 10, packQuantity: 1 };
  assert.equal((await editA([line(ctx.rice, 10), line(atta, 2), bagLine])).status, 200);
  const loose = { stockItemId: atta._id, packId: "base" };
  const attaLines = (body) => share(body, ctx.kitchenA).items.filter((item) => item.stockItemId.name === "Atta");
  const isBag = (item) => Boolean(item.packId);

  // Change quantity on the loose line: only the loose line changes (and is approved).
  const adjusted = await call(ctx.admin, "post", `/${ctx.order._id}/adjust`).send({ godownId: ctx.kitchenA._id, ...loose, quantity: 3 });
  assert.equal(adjusted.status, 200, JSON.stringify(adjusted.body));
  assert.equal(attaLines(adjusted.body).find((item) => !isBag(item)).qtyBaseUnit, 3);
  assert.equal(attaLines(adjusted.body).find(isBag).approvedAt, null);

  // Reject the bag alone; the approved loose line is untouched.
  const rejected = await call(ctx.admin, "post", `/${ctx.order._id}/reject`).send({ godownId: ctx.kitchenA._id, items: [{ stockItemId: atta._id, packId: bag._id }], reason: "Too much" });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.ok(attaLines(rejected.body).find(isBag).rejectedAt);
  assert.equal(attaLines(rejected.body).find((item) => !isBag(item)).rejectedAt, null);

  // Approving the loose line again names only that line.
  assert.equal((await approve({ godownId: ctx.kitchenA._id, items: [loose] })).body.code, "LINE_APPROVED");
});

const attaWithBag = async () => {
  const atta = await StockItem.create({ name: "Atta", stockGroupId: ctx.rice.stockGroupId, unitId: ctx.rice.unitId, pricePerUnit: 40, soldInPacks: true, packs: [{ name: "10 kg bag", size: 10, price: 380 }] });
  const bag = atta.packs[0];
  const bagLine = { stockItemId: atta._id, qtyBaseUnit: 10, packId: bag._id, packName: bag.name, packSize: 10, packQuantity: 1 };
  assert.equal((await editA([line(ctx.rice, 10), line(atta, 2), bagLine])).status, 200);
  return atta;
};
const attaLines = (body) => share(body, ctx.kitchenA).items.filter((item) => item.stockItemId.name === "Atta");

test("rejecting the loose line leaves the pack line waiting", async () => {
  const atta = await attaWithBag();
  const rejected = await call(ctx.admin, "post", `/${ctx.order._id}/reject`).send({ godownId: ctx.kitchenA._id, items: [{ stockItemId: atta._id, packId: "base" }], reason: "Not needed" });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.ok(attaLines(rejected.body).find((item) => !item.packId).rejectedAt);
  assert.equal(attaLines(rejected.body).find((item) => item.packId).rejectedAt, null);
});

test("dispatching the loose line leaves the pack line to follow", async () => {
  const atta = await attaWithBag();
  assert.equal((await approve()).status, 200);
  await call(ctx.admin, "patch", `/${ctx.order._id}/status`).send({ status: "ordered", supplierId: ctx.supplier._id });
  await pricesApproved(ctx.order._id);
  const sent = await call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send({ godownId: ctx.kitchenA._id, items: [{ stockItemId: atta._id, packId: "base" }] });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.ok(attaLines(sent.body).find((item) => !item.packId).dispatchedAt);
  assert.equal(attaLines(sent.body).find((item) => item.packId).dispatchedAt, null);
});

// Bug fix 2026-11-18: approving a kitchen whose every item was rejected said "approved" and wrote a false history line.
test("a kitchen whose items were all rejected one by one cannot be approved", async () => {
  const rejected = await call(ctx.admin, "post", `/${ctx.order._id}/reject`).send({ godownId: ctx.kitchenB._id, items: [{ stockItemId: ctx.rice._id }], reason: "Enough rice" });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  const res = await approve({ godownId: ctx.kitchenB._id });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "NO_ITEMS_TO_APPROVE");
  const saved = await CollaborativePurchaseOrder.findById(ctx.order._id).lean();
  assert.equal(saved.events.filter((event) => event.action === "approved").length, 0);
});

// Bug fix 2026-11-18: quantities that round to nothing gave a 500 instead of a plain message.
test("quantities too small to keep are refused with a message, not a server error", async () => {
  const adjusted = await call(ctx.admin, "post", `/${ctx.order._id}/adjust`).send({ godownId: ctx.kitchenA._id, stockItemId: ctx.rice._id, quantity: 0.0004 });
  assert.equal(adjusted.status, 400, JSON.stringify(adjusted.body));
  assert.ok(adjusted.body.message);
  const edited = await editA([line(ctx.rice, 0.0000001)]);
  assert.equal(edited.status, 400, JSON.stringify(edited.body));
  assert.ok(edited.body.message);
});

// Bug fix 2026-11-18: rejecting a kitchen with nothing left to decide wrote a history line with no items.
test("a kitchen with nothing left to decide cannot be rejected", async () => {
  await call(ctx.admin, "post", `/${ctx.order._id}/reject`).send({ godownId: ctx.kitchenB._id, items: [{ stockItemId: ctx.rice._id }], reason: "Enough rice" });
  const res = await call(ctx.admin, "post", `/${ctx.order._id}/reject`).send({ godownId: ctx.kitchenB._id, reason: "Again" });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.code, "NO_ITEMS_TO_REJECT");
  const saved = await CollaborativePurchaseOrder.findById(ctx.order._id).lean();
  assert.equal(saved.events.filter((event) => event.action === "rejected").length, 1);
});
