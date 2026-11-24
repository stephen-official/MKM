import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { CollaborativePurchaseOrder } from "../models/CollaborativePurchaseOrderModel.js";

// Purchasing › To buy (Anand, 2026-11-24): until the order is bought, the super admin can change a kitchen's items (up, down,
// remove, add) and take a whole kitchen off the order with a reason. Never the last kitchen; nothing once bought.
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
    { name: "Oil", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 120 },
  ]);
  ctx = {
    kitchenA, kitchenB, rice, dal, oil,
    cookA: await createUser({ role: "user", godownId: kitchenA._id }),
    cookB: await createUser({ role: "user", godownId: kitchenB._id }),
    admin: await createUser({ role: "admin" }),
    owner: await createUser({ role: "super_admin" }),
  };
});

const call = (actor, method, path) => request(app)[method](`/api/procurement/collaborative-purchase-orders${path}`).set("Authorization", `Bearer ${actor.token}`);
const idOf = (ref) => String(ref?._id || ref);
const shareOf = (order, kitchen) => order.contributions.find((share) => idOf(share.godownId) === String(kitchen._id));
const amounts = (share) => Object.fromEntries(share.items.filter((line) => !line.rejectedAt).map((line) => [line.stockItemId.name, line.qtyBaseUnit]));

/** Kitchen A: Rice 10 + Dal 4, Kitchen B: Rice 2, approved (To buy). */
const toBuy = async ({ rejectDalForA = false } = {}) => {
  const order = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 10 }, { stockItemId: ctx.dal._id, qtyBaseUnit: 4 }] })).body;
  await call(ctx.cookB, "post", `/${order._id}/contributions`).send({ items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 2 }] });
  await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "closed" });
  if (rejectDalForA) await call(ctx.admin, "post", `/${order._id}/reject`).send({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.dal._id }], reason: "Have enough" });
  const approved = await call(ctx.admin, "post", `/${order._id}/approve`).send({});
  assert.equal(approved.body.status, "approved", JSON.stringify(approved.body));
  return approved.body;
};
const changeA = (actor, order, items) => call(actor, "put", `/${order._id}/kitchens/${ctx.kitchenA._id}/items`).send({ items });

test("the super admin changes a kitchen's items on a To buy order: up, down, removed, added, all approved, kitchen told", async () => {
  const order = await toBuy();
  const res = await changeA(ctx.owner, order, [{ stockItemId: ctx.rice._id, qtyBaseUnit: 6 }, { stockItemId: ctx.oil._id, qtyBaseUnit: 3 }]);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.status, "approved");
  const share = shareOf(res.body, ctx.kitchenA);
  assert.deepEqual(amounts(share), { Rice: 6, Oil: 3 });
  assert.ok(share.items.every((line) => line.approvedAt), "every line stays approved");
  assert.ok(share.approvedAt);
  assert.ok(share.adminChange?.before?.length, "the kitchen is shown what changed");
  assert.deepEqual(amounts(shareOf(res.body, ctx.kitchenB)), { Rice: 2 });
  assert.ok(res.body.events.some((event) => event.action === "items_changed"));
});

test("only the super admin may change items or remove a kitchen on a To buy order", async () => {
  const order = await toBuy();
  assert.equal((await changeA(ctx.admin, order, [{ stockItemId: ctx.rice._id, qtyBaseUnit: 6 }])).status, 403);
  assert.equal((await changeA(ctx.cookA, order, [{ stockItemId: ctx.rice._id, qtyBaseUnit: 6 }])).status, 403);
  assert.equal((await call(ctx.admin, "post", `/${order._id}/reject`).send({ godownId: ctx.kitchenB._id, reason: "x" })).status, 403);
});

test("the super admin removes a whole kitchen with a reason, never single items and never the last kitchen", async () => {
  const order = await toBuy();
  assert.equal((await call(ctx.owner, "post", `/${order._id}/reject`).send({ godownId: ctx.kitchenB._id })).body.code, "REASON_REQUIRED");
  assert.equal((await call(ctx.owner, "post", `/${order._id}/reject`).send({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.dal._id }], reason: "x" })).status, 400);
  const res = await call(ctx.owner, "post", `/${order._id}/reject`).send({ godownId: ctx.kitchenB._id, reason: "Bought locally" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const removed = shareOf(res.body, ctx.kitchenB);
  assert.equal(removed.rejectionReason, "Bought locally");
  assert.ok(removed.items.every((line) => line.rejectedAt));
  assert.equal(res.body.status, "approved");
  const removal = res.body.events.at(-1);
  assert.deepEqual([removal.action, removal.fromStatus, removal.note], ["rejected", "approved", "Bought locally"]);
  assert.equal((await changeA(ctx.owner, res.body, [{ stockItemId: ctx.rice._id, qtyBaseUnit: 1 }])).status, 200, "the other kitchen can still be changed");
  assert.equal((await call(ctx.owner, "put", `/${order._id}/kitchens/${ctx.kitchenB._id}/items`).send({ items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 1 }] })).body.code, "SHARE_REJECTED");
  assert.equal((await call(ctx.owner, "post", `/${order._id}/reject`).send({ godownId: ctx.kitchenA._id, reason: "x" })).body.code, "LAST_KITCHEN");
});

test("an item turned down earlier cannot come back, but sending it back untouched is fine", async () => {
  const order = await toBuy({ rejectDalForA: true });
  const back = await changeA(ctx.owner, order, [{ stockItemId: ctx.rice._id, qtyBaseUnit: 10 }, { stockItemId: ctx.dal._id, qtyBaseUnit: 5 }]);
  assert.equal(back.body.code, "LINE_REJECTED");
  const untouched = await changeA(ctx.owner, order, [{ stockItemId: ctx.rice._id, qtyBaseUnit: 8 }, { stockItemId: ctx.dal._id, qtyBaseUnit: 4 }]);
  assert.equal(untouched.status, 200, JSON.stringify(untouched.body));
  const share = shareOf(untouched.body, ctx.kitchenA);
  assert.deepEqual(amounts(share), { Rice: 8 });
  assert.ok(share.items.some((line) => line.stockItemId.name === "Dal" && line.rejectedAt), "the turned-down line is kept as it was");
  assert.equal((await changeA(ctx.owner, order, [{ stockItemId: ctx.dal._id, qtyBaseUnit: 4 }])).status, 400, "keep at least one item");
});

test("nothing can be changed once the order is bought", async () => {
  const order = await toBuy();
  await CollaborativePurchaseOrder.updateOne({ _id: order._id }, { $set: { status: "ordered" } });
  assert.equal((await changeA(ctx.owner, order, [{ stockItemId: ctx.rice._id, qtyBaseUnit: 6 }])).body.code, "ORDER_CLOSED");
  assert.equal((await call(ctx.owner, "post", `/${order._id}/reject`).send({ godownId: ctx.kitchenB._id, reason: "x" })).body.code, "ORDER_CLOSED");
});
