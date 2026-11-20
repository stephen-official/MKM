import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { startDb, clearDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { GodownStock } from "../models/FlowModels.js";
import { StockAdjustment } from "../models/StockAdjustmentModel.js";

/* Stock › Levels › Import (2026-11-20): a stock count sheet becomes adjustments, all in one transaction. */
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); await syncAllIndexes(); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  ctx = {
    kitchen: await createGodown("Count Kitchen"),
    root: await createUser({ role: "super_admin" }),
    admin: await createUser({ role: "admin" }),
  };
  ctx.rice = await StockItem.create({ name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 50 });
  ctx.dal = await StockItem.create({ name: "Dal", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 90 });
  ctx.salt = await StockItem.create({ name: "Salt", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 20 });
  for (const [product, quantity] of [[ctx.rice, 12], [ctx.dal, 8], [ctx.salt, 5]]) {
    await request(app).post("/api/procurement/opening-balances").set("Authorization", `Bearer ${ctx.root.token}`)
      .send({ godownId: ctx.kitchen._id, stockItemId: product._id, quantityBaseUnit: quantity, effectiveDate: "2020-01-17", reason: "Go-live count" }).expect(201);
  }
});

const post = (who, body) => request(app).post("/api/procurement/stock-counts").set("Authorization", `Bearer ${ctx[who].token}`).send(body);
const row = (product, counted) => ({ godownId: String(ctx.kitchen._id), stockItemId: String(product._id), countedBaseUnit: counted });
const qty = async (product) => (await GodownStock.findOne({ godownId: ctx.kitchen._id, stockItemId: product._id })).qtyBaseUnit;

test("each counted amount that differs becomes an adjustment with the sheet's reason; matching rows are left alone", async () => {
  const res = await post("root", { reason: "Stock count 20 Nov", counts: [row(ctx.rice, 10), row(ctx.dal, 11), row(ctx.salt, 5)] });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.changed.length, 2);
  assert.equal(res.body.unchanged, 1);
  assert.equal(await qty(ctx.rice), 10);
  assert.equal(await qty(ctx.dal), 11);
  assert.equal(await qty(ctx.salt), 5);
  const records = await StockAdjustment.find().sort({ changeBaseUnit: 1 }).lean();
  assert.deepEqual(records.map((r) => [r.changeBaseUnit, r.qtyBeforeBaseUnit, r.qtyAfterBaseUnit, r.reason]), [[-2, 12, 10, "Stock count 20 Nov"], [3, 8, 11, "Stock count 20 Nov"]]);
});

test("one bad row saves nothing, and the message names the product", async () => {
  const other = await createGodown("Other Kitchen");
  const res = await post("root", { reason: "Stock count", counts: [row(ctx.rice, 3), { godownId: String(other._id), stockItemId: String(ctx.dal._id), countedBaseUnit: 4 }] });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "NO_STOCK_RECORD");
  assert.match(res.body.message, /^Dal: /);
  assert.equal(await qty(ctx.rice), 12, "the first row was rolled back");
  assert.equal(await StockAdjustment.countDocuments(), 0);
});

test("the sheet is checked before anything is saved", async () => {
  const check = async (body, code) => {
    const res = await post("root", body);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.code, code);
  };
  await check({ reason: "", counts: [row(ctx.rice, 1)] }, "REASON_REQUIRED");
  await check({ reason: "Count", counts: [] }, "NO_COUNTS");
  await check({ reason: "Count", counts: [row(ctx.rice, -1)] }, "INVALID_COUNT");
  await check({ reason: "Count", counts: [row(ctx.rice, "")] }, "INVALID_COUNT");
  await check({ reason: "Count", counts: [row(ctx.rice, 1), row(ctx.rice, 2)] }, "DUPLICATE_ROW");
  await check({ reason: "Count", counts: [{ godownId: "nope", stockItemId: String(ctx.rice._id), countedBaseUnit: 1 }] }, "INVALID_INPUT");
  assert.equal(await qty(ctx.rice), 12);
});

test("only a super admin can import a count", async () => {
  const res = await post("admin", { reason: "Count", counts: [row(ctx.rice, 1)] });
  assert.equal(res.status, 403);
  assert.equal(await qty(ctx.rice), 12);
});
