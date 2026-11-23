import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";

// A super-admin adds items for a kitchen while the order waits for approval or is approved (Anand, 2026-11-20).
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); await syncAllIndexes(); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const [kitchenA, kitchenB, kitchenC] = await Promise.all([createGodown("Kitchen A"), createGodown("Kitchen B"), createGodown("Kitchen C")]);
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  const [rice, dal, oil] = await StockItem.create([
    { name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 50 },
    { name: "Dal", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 80 },
    { name: "Oil", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 120 },
  ]);
  ctx = {
    kitchenA, kitchenB, kitchenC, rice, dal, oil,
    cookA: await createUser({ role: "user", godownId: kitchenA._id }),
    cookB: await createUser({ role: "user", godownId: kitchenB._id }),
    cookC: await createUser({ role: "user", godownId: kitchenC._id }),
    admin: await createUser({ role: "admin" }),
    owner: await createUser({ role: "super_admin" }),
  };
});

const call = (actor, method, path) => request(app)[method](`/api/procurement/collaborative-purchase-orders${path}`).set("Authorization", `Bearer ${actor.token}`);
const closedOrder = async () => {
  const order = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 10 }, { stockItemId: ctx.dal._id, qtyBaseUnit: 4 }] })).body;
  await call(ctx.cookB, "post", `/${order._id}/contributions`).send({ items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 2 }] });
  const closed = await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "closed" });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  return order;
};
const add = (actor, order, kitchen, items) => call(actor, "post", `/${order._id}/kitchens/${kitchen._id}/items`).send({ items });
const shareOf = (body, kitchen) => body.contributions.find((share) => String(share.godownId?._id || share.godownId) === String(kitchen._id));
const amounts = (share) => Object.fromEntries(share.items.map((line) => [line.stockItemId.name, line.qtyBaseUnit]));

test("a kitchen not on the order joins it with the added items, approved, and sees them as added by the admin", async () => {
  const order = await closedOrder();
  const added = await add(ctx.owner, order, ctx.kitchenC, [{ stockItemId: ctx.oil._id, qtyBaseUnit: 3 }]);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const share = shareOf(added.body, ctx.kitchenC);
  assert.deepEqual(amounts(share), { Oil: 3 });
  assert.ok(share.approvedAt, "the kitchen counts as approved");
  assert.ok(share.items[0].approvedAt);
  assert.deepEqual(share.adminChange.before, []);

  // The kitchen sees the order as its own, with the notice.
  const seen = (await call(ctx.cookC, "get", `/${order._id}`)).body;
  assert.deepEqual(amounts(shareOf(seen, ctx.kitchenC)), { Oil: 3 });
  assert.ok(shareOf(seen, ctx.kitchenC).adminChange);
  assert.equal(seen.events.at(-1).action, "items_changed");
});

test("items added for a kitchen already on the order add up, are approved, and leave its other items waiting", async () => {
  const order = await closedOrder();
  const added = await add(ctx.owner, order, ctx.kitchenA, [{ stockItemId: ctx.rice._id, qtyBaseUnit: 5 }, { stockItemId: ctx.oil._id, qtyBaseUnit: 1 }]);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const share = shareOf(added.body, ctx.kitchenA);
  assert.deepEqual(amounts(share), { Rice: 15, Dal: 4, Oil: 1 });
  const approved = Object.fromEntries(share.items.map((line) => [line.stockItemId.name, Boolean(line.approvedAt)]));
  assert.deepEqual(approved, { Rice: true, Dal: false, Oil: true });
  assert.equal(share.approvedAt, null, "Dal still waits for a decision");
});

test("an approved order takes added items too; an item turned down for the kitchen cannot come back", async () => {
  const order = await closedOrder();
  const rejected = await call(ctx.admin, "post", `/${order._id}/reject`).send({ godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.dal._id }], reason: "Dal in stock" });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.equal((await call(ctx.admin, "post", `/${order._id}/approve`).send({})).status, 200);

  const again = await add(ctx.owner, order, ctx.kitchenA, [{ stockItemId: ctx.dal._id, qtyBaseUnit: 2 }]);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "LINE_REJECTED");

  const added = await add(ctx.owner, order, ctx.kitchenB, [{ stockItemId: ctx.oil._id, qtyBaseUnit: 2 }]);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.status, "approved");
  assert.deepEqual(added.body.combinedItems.map((line) => [line.stockItemId.name, line.qtyBaseUnit]).sort(), [["Oil", 2], ["Rice", 12]]);
});

test("only a super-admin can add, and only while the order waits for approval or is approved", async () => {
  const order = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 10 }] })).body;
  const items = [{ stockItemId: ctx.oil._id, qtyBaseUnit: 1 }];
  assert.equal((await add(ctx.owner, order, ctx.kitchenB, items)).status, 409, "still open: the kitchen adds its own");
  await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "closed" });
  assert.equal((await add(ctx.admin, order, ctx.kitchenB, items)).status, 403);
  assert.equal((await add(ctx.cookB, order, ctx.kitchenB, items)).status, 403);
  assert.equal((await add(ctx.owner, order, { _id: "000000000000000000000000" }, items)).status, 400);
  assert.equal((await add(ctx.owner, order, ctx.kitchenB, [])).status, 400);
  await call(ctx.admin, "post", `/${order._id}/approve`).send({});
  const { Supplier } = await import("../models/SupplierModel.js");
  const supplier = await Supplier.create({ name: "S", nameKey: "s", fssaiLicence: "12345678901234" });
  assert.equal((await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "ordered", supplierId: supplier._id })).status, 200);
  const late = await add(ctx.owner, order, ctx.kitchenB, items);
  assert.equal(late.status, 409);
  assert.equal(late.body.code, "ORDER_CLOSED");
});

test("the office starts one order for several kitchens, each with its own items; kitchens cannot", async () => {
  const body = {
    neededIn: "1w", godownId: ctx.kitchenA._id, items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 10 }],
    alsoFor: [{ godownId: ctx.kitchenB._id, items: [{ stockItemId: ctx.dal._id, qtyBaseUnit: 3 }] }, { godownId: ctx.kitchenC._id, items: [{ stockItemId: ctx.oil._id, qtyBaseUnit: 1 }] }],
  };
  const made = await call(ctx.admin, "post", "/").send(body);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual(made.body.contributions.map((share) => [share.godownId.name, share.items[0].stockItemId.name]), [["Kitchen A", "Rice"], ["Kitchen B", "Dal"], ["Kitchen C", "Oil"]]);
  assert.equal(made.body.status, "open");
  // Each kitchen sees the order as its own, with "raised for your kitchen" in its history.
  const seenB = (await call(ctx.cookB, "get", `/${made.body._id}`)).body;
  assert.ok(seenB.events.some((e) => e.action === "raised" && String(e.godownId?._id || e.godownId) === String(ctx.kitchenB._id)));

  assert.equal((await call(ctx.admin, "post", "/").send({ ...body, alsoFor: [{ godownId: ctx.kitchenA._id, items: body.items }] })).status, 400, "a kitchen once");
  assert.equal((await call(ctx.admin, "post", "/").send({ ...body, alsoFor: [{ godownId: ctx.kitchenB._id, items: [] }] })).status, 400, "items needed");
  assert.equal((await call(ctx.cookA, "post", "/").send({ ...body, godownId: undefined })).status, 403, "kitchens cannot");
});
