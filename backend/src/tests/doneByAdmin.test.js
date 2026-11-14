import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { seedCatalog, stockRow } from "./helpers/fixtures.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { CollaborativePurchaseOrder } from "../models/CollaborativePurchaseOrderModel.js";
import { Transfer } from "../models/FlowModels.js";
import { businessDateOf } from "../executive/params.js";

// What a kitchen's own screens learn about work an admin did for it ("Done by admin").
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const { items } = await seedCatalog(["Rice"]);
  const a = await createGodown("Kitchen A");
  const b = await createGodown("Kitchen B");
  ctx = {
    a, b, rice: items.Rice,
    stockA: await stockRow(a, items.Rice, 20), stockB: await stockRow(b, items.Rice, 20),
    cookA: await createUser({ role: "user", godownId: a._id }), cookA2: await createUser({ role: "user", godownId: a._id }),
    cookB: await createUser({ role: "user", godownId: b._id }), root: await createUser({ role: "super_admin" })
  };
});

const today = businessDateOf(new Date());
const as = (actor) => (method, path) => request(app)[method](path).set("Authorization", `Bearer ${actor.token}`);
const acting = (kitchen) => (method, path) => as(ctx.root)(method, path).set("X-Act-As-Kitchen", String(kitchen._id));
const use = (actor, kitchenRow, extra = {}) => as(actor)("post", "/api/consumptions").send({ date: today, items: [{ stockRecordId: kitchenRow._id, qtyBaseUnit: 1 }], ...extra });

test("a kitchen's usage list shows its own records and what an admin recorded for it, flagged, and nothing from another kitchen or another cook", async () => {
  assert.equal((await use(ctx.cookA, ctx.stockA)).status, 201);
  assert.equal((await use(ctx.root, ctx.stockA, { godownId: ctx.a._id })).status, 201);
  assert.equal((await use(ctx.root, ctx.stockB, { godownId: ctx.b._id })).status, 201);
  assert.equal((await use(ctx.cookA2, ctx.stockA)).status, 201);
  const list = (await as(ctx.cookA)("get", "/api/consumptions/me")).body;
  assert.equal(list.length, 2, "own + admin's for this kitchen; not another cook's, not another kitchen's");
  assert.deepEqual(list.map((row) => row.doneByAdmin).sort(), [false, true]);
  assert.ok(list.every((row) => row.godownId.name === "Kitchen A"));
  const other = (await as(ctx.cookB)("get", "/api/consumptions/me")).body;
  assert.deepEqual(other.map((row) => row.doneByAdmin), [true], "kitchen B sees only the admin's record for B");
});

test("a no-usage day marked by an admin is flagged in the kitchen's own marks", async () => {
  await as(ctx.cookA)("post", "/api/usage-days/none").send({ date: today, reason: "closed" });
  const yesterday = businessDateOf(new Date(Date.now() - 86_400_000));
  assert.equal((await acting(ctx.a)("post", "/api/usage-days/none").send({ date: yesterday, reason: "holiday" })).status, 201);
  const { marks } = (await as(ctx.cookA)("get", "/api/usage-days")).body;
  assert.deepEqual(marks.map((mark) => [mark.date, mark.doneByAdmin]), [[today, false], [yesterday, true]]);
  assert.ok(marks.every((mark) => mark.createdBy === undefined), "who it was is not sent, only whether it was an admin");
});

test("a transfer an admin sent or answered for a kitchen says so, including a rejection", async () => {
  const sent = await acting(ctx.a)("post", "/api/user-transfers").send({ toGodownId: ctx.b._id, items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 2 }] });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const own = await as(ctx.cookA)("post", "/api/user-transfers").send({ toGodownId: ctx.b._id, items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 1 }] });
  assert.equal((await acting(ctx.b)("post", `/api/user-transfers/${sent.body._id}/reject`).send({})).status, 200);
  assert.equal((await as(ctx.cookB)("post", `/api/user-transfers/${own.body._id}/accept`).send({})).status, 200);

  const history = (await as(ctx.cookB)("get", "/api/user-transfers/history")).body;
  const byId = Object.fromEntries(history.map((row) => [row._id, row]));
  assert.deepEqual([byId[sent.body._id]?.createdByAdmin, byId[sent.body._id]?.answeredByAdmin], [true, true], "sent by the admin, rejected by the admin");
  assert.deepEqual([byId[own.body._id]?.createdByAdmin, byId[own.body._id]?.answeredByAdmin], [false, false], "the kitchens' own are not flagged");
  assert.equal(String((await Transfer.findById(sent.body._id).lean()).rejectedBy), String(ctx.root.user._id));
});

test("an order's history credits the admin side, not the kitchen, for what an admin did acting as the kitchen", async () => {
  const group = await StockGroup.create({ name: "Dairy" });
  const unit = await Unit.create({ name: "Litre", symbol: "L" });
  const milk = await StockItem.create({ name: "Milk", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 40 });
  const opened = await as(ctx.cookA)("post", "/api/procurement/collaborative-purchase-orders").send({ neededIn: "1w", items: [{ stockItemId: milk._id, qtyBaseUnit: 5 }] });
  const path = `/api/procurement/collaborative-purchase-orders/${opened.body._id}/contributions`;
  assert.equal((await acting(ctx.b)("post", path).send({ items: [{ stockItemId: milk._id, qtyBaseUnit: 2 }] })).status, 201);
  const order = await CollaborativePurchaseOrder.findById(opened.body._id).lean();
  const joined = order.events.find((event) => event.action === "joined");
  assert.equal(joined.actorRole, "admin");
  assert.equal(String(joined.actorId), String(ctx.root.user._id));
  assert.equal(order.events.find((event) => event.action === "raised").actorRole, "kitchen", "a cook's own action is still the kitchen's");
});
