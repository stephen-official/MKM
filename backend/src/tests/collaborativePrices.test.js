import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { Supplier } from "../models/SupplierModel.js";

// Prices on a bought order (Anand, 2026-11-20): one per item, per its base unit (bags count in kg). The super admin fills them
// in and approves them; Master data takes them and sending opens. Kitchens never see prices.
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); await syncAllIndexes(); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const kitchenA = await createGodown("Kitchen A");
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  const rice = await StockItem.create({ name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 50, soldInPacks: true, packs: [{ name: "25 kg bag", size: 25, price: 1200 }] });
  const dal = await StockItem.create({ name: "Dal", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 80 });
  const supplier = await Supplier.create({ name: "Sri Lakshmi Traders", nameKey: "sri lakshmi traders", fssaiLicence: "12345678901234" });
  ctx = {
    kitchenA, rice, dal, supplier,
    cookA: await createUser({ role: "user", godownId: kitchenA._id }),
    admin: await createUser({ role: "admin" }),
    owner: await createUser({ role: "super_admin" }),
  };
  const bag = rice.packs[0];
  const created = await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [
    { stockItemId: rice._id, qtyBaseUnit: 10 },
    { stockItemId: rice._id, packId: bag._id, packName: bag.name, packSize: 25, packQuantity: 2, qtyBaseUnit: 50 },
    { stockItemId: dal._id, qtyBaseUnit: 4 },
  ] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  ctx.order = created.body;
  ctx.bag = bag;
  await call(ctx.admin, "post", `/${ctx.order._id}/approve`).send({});
  const bought = await call(ctx.admin, "patch", `/${ctx.order._id}/status`).send({ status: "ordered", supplierId: supplier._id });
  assert.equal(bought.status, 200, JSON.stringify(bought.body));
});

const call = (actor, method, path) => request(app)[method](`/api/procurement/collaborative-purchase-orders${path}`).set("Authorization", `Bearer ${actor.token}`);
const prices = (actor, list) => call(actor, "patch", `/${ctx.order._id}/prices`).send({ prices: list });
const approve = (actor) => call(actor, "post", `/${ctx.order._id}/prices/approve`).send({});
// Everything arrived (Distribution › Yet to receive), so sending opens.
const allArrived = () => call(ctx.admin, "post", `/${ctx.order._id}/arrival`).send({ items: [{ stockItemId: ctx.rice._id, receivedQtyBaseUnit: 60 }, { stockItemId: ctx.dal._id, receivedQtyBaseUnit: 4 }] });

test("sending waits for approved prices; approving needs every row priced and updates Master data", async () => {
  const early = await call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send({});
  assert.equal(early.status, 409);
  assert.equal(early.body.code, "PRICES_NOT_APPROVED");

  assert.equal((await prices(ctx.admin, [{ stockItemId: ctx.rice._id, price: 52 }])).status, 403, "only the super admin");
  assert.equal((await prices(ctx.owner, [{ stockItemId: ctx.rice._id, price: 0 }])).status, 400);
  const partly = await prices(ctx.owner, [{ stockItemId: ctx.rice._id, price: 52.5 }]);
  assert.equal(partly.status, 200, JSON.stringify(partly.body));
  const missing = await approve(ctx.owner);
  assert.equal(missing.status, 409);
  assert.equal(missing.body.code, "PRICES_MISSING");

  assert.equal((await prices(ctx.owner, [{ stockItemId: ctx.dal._id, price: 85 }])).status, 200);
  const approved = await approve(ctx.owner);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.ok(approved.body.pricesApprovedAt);

  const rice = await StockItem.findById(ctx.rice._id).lean();
  assert.equal(rice.pricePerUnit, 52.5);
  assert.equal(rice.packs[0].price, 1200, "a bag's own price is left as it was");
  assert.ok(rice.priceUpdatedAt);
  assert.equal((await StockItem.findById(ctx.dal._id).lean()).pricePerUnit, 85);

  // Approved prices are final, and sending opens.
  assert.equal((await prices(ctx.owner, [{ stockItemId: ctx.dal._id, price: 90 }])).body.code, "PRICES_APPROVED");
  assert.equal((await call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send({})).body.code, "ARRIVAL_NOT_CHECKED");
  assert.equal((await allArrived()).status, 200);
  assert.equal((await call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send({})).status, 200);
});

test("kitchens never see the prices, and received batches carry the order's price per kg, bags included", async () => {
  await prices(ctx.owner, [{ stockItemId: ctx.rice._id, price: 60 }, { stockItemId: ctx.dal._id, price: 85 }]);
  assert.equal((await approve(ctx.owner)).status, 200);
  const seen = (await call(ctx.cookA, "get", `/${ctx.order._id}`)).body;
  assert.equal(seen.prices, undefined);
  assert.ok(!seen.events.some((event) => /^Prices /.test(event.note || "")), "no price entries in the kitchen's history");
  const office = (await call(ctx.admin, "get", `/${ctx.order._id}`)).body;
  assert.ok(office.events.some((event) => event.note === "Prices approved"));

  await allArrived();
  await call(ctx.admin, "post", `/${ctx.order._id}/dispatch`).send({});
  const photos = { goods: "https://x/g.jpg", label: "https://x/l.jpg" };
  const received = await call(ctx.cookA, "post", `/${ctx.order._id}/receive`).send({ items: [
    { stockItemId: ctx.rice._id, packId: "base", photos, expiryDate: "2030-01-01" },
    { stockItemId: ctx.rice._id, packId: ctx.bag._id, photos, expiryDate: "2030-01-01" },
    { stockItemId: ctx.dal._id, photos, expiryDate: "2030-01-01" },
  ] });
  assert.equal(received.status, 200, JSON.stringify(received.body));
  const { StockBatch } = await import("../models/StockBatchModel.js");
  const batches = await StockBatch.find({}).lean();
  const byQty = Object.fromEntries(batches.map((b) => [`${String(b.stockItemId) === String(ctx.dal._id) ? "dal" : "rice"}:${b.receivedQtyBaseUnit}`, b.unitPrice]));
  assert.deepEqual(byQty, { "rice:10": 60, "rice:50": 60, "dal:4": 85 }, "loose and bag rice both at the price per kg");
});
