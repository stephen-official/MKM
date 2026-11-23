import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { Supplier } from "../models/SupplierModel.js";

// Distribution › Yet to receive (Anand, 2026-11-21): the admin checks what arrived; short items are split between the kitchens,
// a kitchen that gets nothing has the line closed as "Not delivered", and extra is only noted. Sending waits for this check.
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); await syncAllIndexes(); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const [kitchenA, kitchenB] = await Promise.all([createGodown("Kitchen A"), createGodown("Kitchen B")]);
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  const rice = await StockItem.create({ name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 50 });
  const dal = await StockItem.create({ name: "Dal", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 80 });
  const supplier = await Supplier.create({ name: "Sri Lakshmi Traders", nameKey: "sri lakshmi traders", fssaiLicence: "12345678901234" });
  ctx = {
    kitchenA, kitchenB, rice, dal,
    cookA: await createUser({ role: "user", godownId: kitchenA._id }),
    cookB: await createUser({ role: "user", godownId: kitchenB._id }),
    admin: await createUser({ role: "admin" }),
    owner: await createUser({ role: "super_admin" }),
  };
  const order = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [{ stockItemId: rice._id, qtyBaseUnit: 30 }, { stockItemId: dal._id, qtyBaseUnit: 4 }] })).body;
  await call(ctx.cookB, "post", `/${order._id}/contributions`).send({ items: [{ stockItemId: rice._id, qtyBaseUnit: 20 }, { stockItemId: dal._id, qtyBaseUnit: 2 }] });
  await call(ctx.admin, "post", `/${order._id}/approve`).send({});
  await call(ctx.admin, "patch", `/${order._id}/status`).send({ status: "ordered", supplierId: supplier._id });
  await call(ctx.owner, "patch", `/${order._id}/prices`).send({ prices: [{ stockItemId: rice._id, price: 50 }, { stockItemId: dal._id, price: 80 }] });
  await call(ctx.owner, "post", `/${order._id}/prices/approve`).send({});
  ctx.order = order;
});

const call = (actor, method, path) => request(app)[method](`/api/procurement/collaborative-purchase-orders${path}`).set("Authorization", `Bearer ${actor.token}`);
const arrival = (items, actor = ctx.admin) => call(actor, "post", `/${ctx.order._id}/arrival`).send({ items });
const lineOf = (body, kitchen, product) => body.contributions.find((s) => String(s.godownId?._id || s.godownId) === String(kitchen._id))
  .items.find((l) => String(l.stockItemId?._id || l.stockItemId) === String(product._id));

test("everything arrived: nothing changes for the kitchens, extra is only noted, and sending opens", async () => {
  assert.equal((await call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send({})).body.code, "ARRIVAL_NOT_CHECKED");
  assert.equal((await arrival([{ stockItemId: ctx.rice._id, receivedQtyBaseUnit: 50 }, { stockItemId: ctx.dal._id, receivedQtyBaseUnit: 6 }], ctx.cookA)).status, 403);
  const done = await arrival([{ stockItemId: ctx.rice._id, receivedQtyBaseUnit: 55 }, { stockItemId: ctx.dal._id, receivedQtyBaseUnit: 6 }]);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.ok(done.body.arrivalCheckedAt);
  assert.deepEqual(done.body.arrivals.map((a) => [a.orderedQtyBaseUnit, a.receivedQtyBaseUnit]), [[50, 55], [6, 6]]);
  assert.equal(lineOf(done.body, ctx.kitchenA, ctx.rice).qtyBaseUnit, 30, "extra is not sent");
  assert.equal((await arrival([{ stockItemId: ctx.rice._id, receivedQtyBaseUnit: 50 }, { stockItemId: ctx.dal._id, receivedQtyBaseUnit: 6 }])).body.code, "ARRIVAL_CHECKED");
  assert.equal((await call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send({})).status, 200);
});

test("items can be checked one at a time; the order is ready to send once every item is checked", async () => {
  const first = await arrival([{ stockItemId: ctx.rice._id, receivedQtyBaseUnit: 50 }]);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.arrivalCheckedAt, null);
  assert.equal((await call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send({})).body.code, "ARRIVAL_NOT_CHECKED");
  assert.equal((await arrival([{ stockItemId: ctx.rice._id, receivedQtyBaseUnit: 50 }])).body.code, "ITEM_CHECKED");
  // Dal did not come at all: both kitchens' dal lines close, and the order is complete for checking.
  const last = await arrival([{ stockItemId: ctx.dal._id, receivedQtyBaseUnit: 0, split: [{ godownId: ctx.kitchenA._id, qtyBaseUnit: 0 }, { godownId: ctx.kitchenB._id, qtyBaseUnit: 0 }] }]);
  assert.equal(last.status, 200, JSON.stringify(last.body));
  assert.ok(last.body.arrivalCheckedAt);
  assert.equal(lineOf(last.body, ctx.kitchenA, ctx.dal).rejectionReason, "Not delivered: the supplier did not send it");
  assert.equal((await call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send({})).status, 200);
});

test("short items are split as the admin says; a kitchen that gets nothing has the line closed; the kitchen sees why", async () => {
  const rice = (a, b) => ({ stockItemId: ctx.rice._id, receivedQtyBaseUnit: 40, split: [{ godownId: ctx.kitchenA._id, qtyBaseUnit: a }, { godownId: ctx.kitchenB._id, qtyBaseUnit: b }] });
  const dal = { stockItemId: ctx.dal._id, receivedQtyBaseUnit: 2, split: [{ godownId: ctx.kitchenA._id, qtyBaseUnit: 2 }, { godownId: ctx.kitchenB._id, qtyBaseUnit: 0 }] };
  assert.equal((await arrival([{ stockItemId: ctx.rice._id, receivedQtyBaseUnit: 40 }, dal])).body.code, "SPLIT_REQUIRED");
  assert.equal((await arrival([rice(30, 15), dal])).body.code, "BAD_SPLIT", "not more than arrived");
  assert.equal((await arrival([rice(35, 5), dal])).body.code, "BAD_SPLIT", "no kitchen gets more than it asked for");

  const done = await arrival([rice(24, 16), dal]);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const aRice = lineOf(done.body, ctx.kitchenA, ctx.rice);
  assert.deepEqual([aRice.qtyBaseUnit, aRice.requestedQtyBaseUnit], [24, 30]);
  assert.equal(lineOf(done.body, ctx.kitchenB, ctx.rice).qtyBaseUnit, 16);
  const bDal = lineOf(done.body, ctx.kitchenB, ctx.dal);
  assert.ok(bDal.rejectedAt);
  assert.equal(bDal.rejectionReason, "Not delivered: the supplier sent less");

  const seen = (await call(ctx.cookB, "get", `/${ctx.order._id}`)).body;
  assert.ok(seen.events.some((e) => e.action === "quantity_changed" && e.note === "The supplier sent less"));
  assert.ok(seen.events.some((e) => e.action === "lines_closed" && /sent less/.test(e.note)));
});
