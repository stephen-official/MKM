import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { GodownStock } from "../models/FlowModels.js";
import { StockBatch } from "../models/StockBatchModel.js";
import { DeliveryTicket } from "../models/DeliveryTicketModel.js";
import { Supplier } from "../models/SupplierModel.js";
import { pricesApproved } from "./helpers/prices.js";

// A super admin receives a delivery for a kitchen through the kitchen's own receiving code (Store › Orders).
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); await syncAllIndexes(); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const kitchenA = await createGodown("Kitchen A");
  const kitchenB = await createGodown("Kitchen B");
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  const rice = await StockItem.create({ name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 50 });
  const supplier = await Supplier.create({ name: "Sri Lakshmi Traders", nameKey: "sri lakshmi traders", fssaiLicence: "12345678901234" });
  ctx = {
    kitchenA, kitchenB, rice, supplier,
    cookA: await createUser({ role: "user", godownId: kitchenA._id }),
    admin: await createUser({ role: "admin" }), root: await createUser({ role: "super_admin" })
  };
  const order = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [{ stockItemId: rice._id, qtyBaseUnit: 10 }] })).body;
  await call(ctx.admin, "post", `/${order._id}/approve`).send({});
  await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "ordered", supplierId: supplier._id });
  await pricesApproved(order._id);
  await call(ctx.admin, "post", `/${order._id}/dispatch`).send({ godownId: kitchenA._id });
  ctx.order = order;
});

const call = (actor, method, path) => request(app)[method](`/api/procurement/collaborative-purchase-orders${path}`).set("Authorization", `Bearer ${actor.token}`);
const actingFor = (kitchen) => (method, path) => call(ctx.root, method, path).set("X-Act-As-Kitchen", String(kitchen._id));
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
const stockOf = async (kitchen) => Number((await GodownStock.findOne({ godownId: kitchen._id, stockItemId: ctx.rice._id }).lean())?.qtyBaseUnit || 0);

test("a super admin uploads the two photos and receives the delivery for the kitchen, once even if the request is repeated", async () => {
  const acting = actingFor(ctx.kitchenA);
  const goods = await acting("post", `/${ctx.order._id}/photos`).attach("photo", jpeg, { filename: "goods.jpg", contentType: "image/jpeg" });
  const label = await acting("post", `/${ctx.order._id}/photos`).attach("photo", jpeg, { filename: "label.jpg", contentType: "image/jpeg" });
  assert.equal(goods.status, 201, JSON.stringify(goods.body));
  assert.equal(label.status, 201, JSON.stringify(label.body));

  const body = { items: [{ stockItemId: ctx.rice._id, photos: { goods: goods.body.url, label: label.body.url }, expiryDate: "2030-01-31", storage: "room" }] };
  const first = await acting("post", `/${ctx.order._id}/receive`).set("Idempotency-Key", "admin-receive-1").send(body);
  const retry = await acting("post", `/${ctx.order._id}/receive`).set("Idempotency-Key", "admin-receive-1").send(body);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(retry.body, first.body);
  assert.ok(first.body.contributions[0].items[0].deliveredAt, "the line is marked received");
  assert.equal(await stockOf(ctx.kitchenA), 10);
  assert.equal(await stockOf(ctx.kitchenB), 0, "another kitchen is untouched");
  const batch = await StockBatch.findOne({ godownId: ctx.kitchenA._id, stockItemId: ctx.rice._id }).lean();
  assert.equal(String(batch.createdBy), String(ctx.root.user._id), "the stock batch names the admin as the doer");
  assert.equal(await StockBatch.countDocuments({ sourceId: ctx.order._id }), 1);
});

test("without naming the kitchen, or for a kitchen that is not on the order, nothing is received", async () => {
  const body = { items: [{ stockItemId: ctx.rice._id, photos: { goods: "/uploads/receipts/a.jpg", label: "/uploads/receipts/b.jpg" }, expiryDate: "2030-01-31" }] };
  assert.equal((await call(ctx.root, "post", `/${ctx.order._id}/receive`).send(body)).status, 403);
  const wrong = await actingFor(ctx.kitchenB)("post", `/${ctx.order._id}/receive`).send(body);
  assert.ok(wrong.status >= 400 && wrong.status < 500, `got ${wrong.status}`);
  assert.equal(await stockOf(ctx.kitchenA), 0);
  assert.equal(await stockOf(ctx.kitchenB), 0);
});

test("a super admin reports a problem for the kitchen, with a voice note: a ticket is raised for that kitchen and nothing enters its stock yet", async () => {
  const acting = actingFor(ctx.kitchenA);
  const goods = await acting("post", `/${ctx.order._id}/photos`).attach("photo", jpeg, { filename: "goods.jpg", contentType: "image/jpeg" });
  const voice = await acting("post", `/${ctx.order._id}/voice-notes`).attach("audio", Buffer.alloc(64, 2), { filename: "note.webm", contentType: "audio/webm" });
  assert.equal(voice.status, 201, JSON.stringify(voice.body));
  const body = { items: [{
    stockItemId: ctx.rice._id, photos: { goods: goods.body.url },
    problem: { reason: "short", receivedQtyBaseUnit: 6, note: "Two bags torn", voiceNoteUrl: voice.body.url }, expiryDate: "2030-01-31"
  }] };
  const res = await acting("post", `/${ctx.order._id}/receive`).set("Idempotency-Key", "admin-problem-1").send(body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const ticket = await DeliveryTicket.findOne({ orderId: ctx.order._id }).lean();
  assert.equal(String(ticket.godownId), String(ctx.kitchenA._id));
  assert.equal(String(ticket.raisedBy), String(ctx.root.user._id), "the ticket names the admin as the one who raised it");
  assert.equal(ticket.reason, "short");
  assert.equal(ticket.receivedQtyBaseUnit, 6);
  assert.equal(ticket.voiceNoteUrl, voice.body.url);
  assert.equal(await stockOf(ctx.kitchenA), 0, "nothing enters stock until the problem is settled");
});
