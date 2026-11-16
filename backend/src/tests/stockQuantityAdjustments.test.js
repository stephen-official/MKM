import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { startDb, clearDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { GodownStock } from "../models/FlowModels.js";
import { StockBatch } from "../models/StockBatchModel.js";
import { StockAdjustment } from "../models/StockAdjustmentModel.js";

let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); await syncAllIndexes(); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const group = await StockGroup.create({ name: "Fresh food" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  ctx = {
    kitchen: await createGodown("Adjust Kitchen"),
    root: await createUser({ role: "super_admin" }),
    admin: await createUser({ role: "admin" }),
  };
  ctx.kitchenUser = await createUser({ role: "user", godownId: ctx.kitchen._id });
  ctx.product = await StockItem.create({ name: "Tomatoes", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 40 });
  // 12 kg already in stock, from an opening balance.
  await request(app).post("/api/procurement/opening-balances").set("Authorization", `Bearer ${ctx.root.token}`)
    .send({ godownId: ctx.kitchen._id, stockItemId: ctx.product._id, quantityBaseUnit: 12, effectiveDate: "2020-01-17", reason: "Go-live count" }).expect(201);
});

const post = (who, body, key) => {
  const req = request(app).post("/api/procurement/stock-adjustments").set("Authorization", `Bearer ${ctx[who].token}`);
  if (key) req.set("Idempotency-Key", key);
  return req.send(body);
};
const valid = (extra = {}) => ({ godownId: ctx.kitchen._id, stockItemId: ctx.product._id, changeBaseUnit: 3, reason: "Stocktake: found 3 more", ...extra });
const stockQty = async () => (await GodownStock.findOne({ godownId: ctx.kitchen._id, stockItemId: ctx.product._id })).qtyBaseUnit;

test("adding stock raises the balance, makes a priced batch and keeps before and after", async () => {
  const res = await post("root", valid());
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(await stockQty(), 15);
  const batch = await StockBatch.findOne({ sourceType: "adjustment" });
  assert.equal(batch.remainingQtyBaseUnit, 3);
  assert.equal(batch.unitPrice, 40);
  const record = await StockAdjustment.findOne();
  assert.equal(record.qtyBeforeBaseUnit, 12);
  assert.equal(record.qtyAfterBaseUnit, 15);
  assert.equal(record.reason, "Stocktake: found 3 more");
  assert.equal(String(record.createdBy), String(ctx.root.user._id));
  assert.equal(String(record.batchId), String(batch._id));
});

test("removing stock takes the soonest-expiring batch first and records which", async () => {
  // Keeps 12 kg total: the opening 12 kg stays; add an expiring 5 kg batch and raise the balance to 17 kg.
  const soon = await StockBatch.create({ godownId: ctx.kitchen._id, stockItemId: ctx.product._id, sourceType: "distribution", receivedQtyBaseUnit: 5, remainingQtyBaseUnit: 5, unitPrice: 40, expiryDate: new Date(Date.now() + 3 * 86400000) });
  await GodownStock.updateOne({ godownId: ctx.kitchen._id, stockItemId: ctx.product._id }, { qtyBaseUnit: 17 });
  const res = await post("root", valid({ changeBaseUnit: -7, reason: "Spoiled in storage" }));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(await stockQty(), 10);
  assert.equal((await StockBatch.findById(soon._id)).remainingQtyBaseUnit, 0);
  const record = await StockAdjustment.findOne();
  assert.equal(record.allocations.length, 2);
  assert.equal(String(record.allocations[0].batchId), String(soon._id));
  assert.equal(record.allocations[0].qtyBaseUnit, 5);
});

test("cannot remove more than is in stock, and nothing changes", async () => {
  const res = await post("root", valid({ changeBaseUnit: -13 }));
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "INSUFFICIENT_STOCK");
  assert.equal(await stockQty(), 12);
  assert.equal(await StockAdjustment.countDocuments(), 0);
});

test("a product with no stock record is sent to opening balance", async () => {
  const other = await StockItem.create({ name: "Onions", stockGroupId: ctx.product.stockGroupId, unitId: ctx.product.unitId, pricePerUnit: 30 });
  const res = await post("root", valid({ stockItemId: other._id }));
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "NO_STOCK_RECORD");
  assert.equal(await GodownStock.countDocuments({ stockItemId: other._id }), 0);
});

test("checks the input and who is asking", async () => {
  assert.equal((await post("root", valid({ changeBaseUnit: 0 }))).body.code, "INVALID_CHANGE");
  assert.equal((await post("root", valid({ changeBaseUnit: "abc" }))).body.code, "INVALID_CHANGE");
  assert.equal((await post("root", valid({ changeBaseUnit: "" }))).body.code, "INVALID_CHANGE");
  assert.equal((await post("root", valid({ reason: "  " }))).body.code, "REASON_REQUIRED");
  assert.equal((await post("root", valid({ godownId: "nope" }))).body.code, "INVALID_INPUT");
  assert.equal((await post("admin", valid())).status, 403); // admins are locked out for now
  assert.equal((await post("kitchenUser", valid())).status, 403);
  assert.equal((await request(app).post("/api/procurement/stock-adjustments").send(valid())).status, 401);
  assert.equal(await StockAdjustment.countDocuments(), 0);
});

test("a retry with the same key adjusts once", async () => {
  const first = await post("root", valid(), "adjust-key-1");
  const second = await post("root", valid(), "adjust-key-1");
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal(await stockQty(), 15);
  assert.equal(await StockAdjustment.countDocuments(), 1);
});

test("the Product Ledger shows adjustments as ADJUSTMENT rows and still balances", async () => {
  await post("root", valid({ changeBaseUnit: 3 }));
  await post("root", valid({ changeBaseUnit: -2, reason: "Dropped a crate" }));
  const res = await request(app).get(`/api/product-ledger/${ctx.product._id}`).query({ godownId: String(ctx.kitchen._id) })
    .set("Authorization", `Bearer ${ctx.root.token}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const rows = res.body.ledger.filter((row) => row.type === "ADJUSTMENT");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].qtyIn, 3);
  assert.equal(rows[1].qtyOut, 2);
  assert.equal(rows[1].reference, "Dropped a crate");
  assert.equal(res.body.currentStock, 13);
  assert.equal(res.body.ledger.at(-1).balance, 13);
});
