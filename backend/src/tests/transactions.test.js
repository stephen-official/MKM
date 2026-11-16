import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import mongoose from "mongoose";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { consumption, insertRaw, purchaseOrder, seedCatalog } from "./helpers/fixtures.js";
import { Consumption, Distribution, Transfer } from "../models/FlowModels.js";
import { CollaborativePurchaseOrder } from "../models/CollaborativePurchaseOrderModel.js";
import { StockBatch } from "../models/StockBatchModel.js";
import { Supplier } from "../models/SupplierModel.js";
import { parsePeriod, sharedOrderStatus, sumKnown } from "../modules/transactions/transactionRules.js";

let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const { items } = await seedCatalog(["Rice", "Dal"]);
  const main = await createGodown("Main Kitchen");
  const junior = await createGodown("Junior Kitchen");
  ctx = {
    items, main, junior,
    admin: await createUser({ role: "admin" }),
    cook: await createUser({ role: "user", godownId: main._id, name: "Cook Asha" }),
  };
});

const get = (actor, query) => request(app).get("/api/transactions").query(query).set("Authorization", `Bearer ${actor.token}`);

test("only admins may read transactions, and the period is checked", async () => {
  assert.equal((await get(ctx.cook, { from: "2026-11-01", to: "2026-11-14" })).status, 403);
  const missing = await get(ctx.admin, {});
  assert.equal(missing.status, 400);
  assert.equal(missing.body.code, "INVALID_PERIOD");
  assert.equal((await get(ctx.admin, { from: "2026-11-14", to: "2026-11-01" })).body.code, "INVALID_PERIOD");
  assert.equal((await get(ctx.admin, { from: "2025-01-01", to: "2026-11-14" })).body.code, "PERIOD_TOO_LONG");
  const empty = await get(ctx.admin, { from: "2026-11-01", to: "2026-11-14" });
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body, { data: [], meta: { period: { from: "2026-11-01", to: "2026-11-14" }, truncated: false } });
});

test("usage, transfers, shared orders and the old buying list come back as one row per record, newest first", async () => {
  const { items, main, junior, cook, admin } = ctx;
  const supplier = await Supplier.create({ name: "Kurnool Traders", nameKey: "kurnool traders", fssaiLicence: "12345678901234" });
  const usage = await consumption(main, { date: "2026-11-10", createdAt: "2026-11-10T05:00:00Z", lines: [[items.Rice, 4, 48], [items.Dal, 1]] });
  await Consumption.updateOne({ _id: usage._id }, { $set: { userId: cook.user._id } });

  await insertRaw(Transfer, [{
    fromGodownId: main._id, toGodownId: junior._id, createdBy: cook.user._id, acceptedBy: admin.user._id, status: "accepted",
    createdAt: "2026-11-11T05:00:00Z",
    items: [{ stockItemId: items.Rice._id, qtyBaseUnit: 2, batchAllocations: [{ batchId: new mongoose.Types.ObjectId(), qtyBaseUnit: 2, unitPrice: 12 }] }],
  }]);

  const [order] = await insertRaw(CollaborativePurchaseOrder, [{
    orderNo: "ORD-0001", createdBy: admin.user._id, createdByGodown: main._id, status: "ordered", supplierId: supplier._id,
    createdAt: "2026-11-12T05:00:00Z",
    contributions: [
      { godownId: main._id, userId: cook.user._id, items: [{ stockItemId: items.Rice._id, qtyBaseUnit: 10 }], dispatchedAt: new Date("2026-11-12T08:00:00Z"), deliveredAt: new Date("2026-11-12T09:00:00Z") },
      { godownId: junior._id, userId: cook.user._id, items: [{ stockItemId: items.Dal._id, qtyBaseUnit: 5 }], dispatchedAt: new Date("2026-11-12T08:00:00Z") },
    ],
  }]);
  await StockBatch.create({ godownId: main._id, stockItemId: items.Rice._id, sourceType: "collaborative_order", sourceId: order._id, receivedQtyBaseUnit: 10, remainingQtyBaseUnit: 10, unitPrice: 11 });

  const old = await purchaseOrder("2026-11-13T05:00:00Z", [[items.Dal, 3, 20]], { status: "distributed" });
  await insertRaw(Distribution, [{ purchaseOrderId: old._id, allocations: [{ godownId: junior._id, stockItemId: items.Dal._id, qtyBaseUnit: 3, unitPrice: 20 }] }]);

  // Outside the period: not listed.
  await consumption(main, { date: "2026-10-31", createdAt: "2026-10-31T05:00:00Z", lines: [[items.Rice, 1, 12]] });

  const res = await get(admin, { from: "2026-11-01", to: "2026-11-14" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const rows = res.body.data;
  assert.deepEqual(rows.map((row) => [row.kind, row.source, row.status]), [
    ["purchase", "old_buying_list", "distributed"],
    ["purchase", "shared_order", "on_the_way"],
    ["transfer", null, "accepted"],
    ["usage", "direct", "recorded"],
  ]);
  const [oldRow, sharedRow, transferRow, usageRow] = rows;

  assert.equal(usageRow.kitchens[0].name, "Main Kitchen");
  assert.equal(usageRow.by, "Cook Asha");
  assert.equal(usageRow.day, "2026-11-10");
  assert.equal(usageRow.itemCount, 2);
  assert.equal(usageRow.value, 48);
  assert.equal(usageRow.valueComplete, false, "Dal had no price at issue");
  assert.equal(usageRow.items[0].name, "Rice");
  assert.equal(usageRow.items[0].unit, "kg");

  assert.equal(transferRow.from.name, "Main Kitchen");
  assert.equal(transferRow.to.name, "Junior Kitchen");
  assert.equal(transferRow.statusLabel, "Accepted");
  assert.equal(transferRow.value, 24);
  assert.equal(transferRow.valueComplete, true);
  assert.match(transferRow.reference, /^TR-[0-9A-F]{6}$/);

  assert.equal(sharedRow.reference, "ORD-0001");
  assert.equal(sharedRow.statusLabel, "On the way");
  assert.equal(sharedRow.supplier, "Kurnool Traders");
  assert.deepEqual(sharedRow.kitchens.map((k) => k.name), ["Main Kitchen", "Junior Kitchen"]);
  assert.equal(sharedRow.value, 110, "only the received batch carries a price");
  assert.equal(sharedRow.valueComplete, false);
  assert.deepEqual(sharedRow.items.map((line) => [line.name, line.kitchen, line.qty]), [["Rice", "Main Kitchen", 10], ["Dal", "Junior Kitchen", 5]]);

  assert.equal(oldRow.statusLabel, "Distributed");
  assert.equal(oldRow.value, 60);
  assert.deepEqual(oldRow.kitchens.map((k) => k.name), ["Junior Kitchen"]);
});

test("the period is business days in Kolkata, both ends included", async () => {
  // 18:31 UTC on 14 Nov is 00:01 IST on 15 Nov: outside a period ending on the 14th.
  await insertRaw(Transfer, [
    { fromGodownId: ctx.main._id, toGodownId: ctx.junior._id, createdBy: ctx.cook.user._id, items: [], createdAt: "2026-11-14T18:31:00Z" },
    { fromGodownId: ctx.main._id, toGodownId: ctx.junior._id, createdBy: ctx.cook.user._id, items: [], createdAt: "2026-10-31T18:31:00Z" },
  ]);
  const rows = (await get(ctx.admin, { from: "2026-11-01", to: "2026-11-14" })).body.data;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].day, "2026-11-01");
  assert.equal(rows[0].status, "pending");
  assert.equal(rows[0].value, null);
});

test("rules: periods, shared-order steps and known-amount sums", () => {
  assert.deepEqual(parsePeriod({ from: "2026-01-01", to: "2026-12-31" }), { from: "2026-01-01", to: "2026-12-31" });
  assert.throws(() => parsePeriod({ from: "2026-02-30", to: "2026-03-01" }), /start and an end date/);
  assert.equal(sharedOrderStatus({ status: "open", contributions: [] }), "open");
  assert.equal(sharedOrderStatus({ status: "ordered", contributions: [{ items: [{}] }] }), "ordered");
  assert.equal(sharedOrderStatus({ status: "ordered", completedAt: new Date(), contributions: [{ items: [{}] }] }), "completed");
  assert.equal(sharedOrderStatus({ status: "ordered", contributions: [{ items: [{ dispatchedAt: new Date() }] }] }), "on_the_way");
  assert.equal(sharedOrderStatus({ status: "ordered", contributions: [{ deliveredAt: new Date(), items: [] }] }), "delivered");
  assert.deepEqual(sumKnown([]), { value: null, complete: false });
  assert.deepEqual(sumKnown([10.005, 0.1]), { value: 10.11, complete: true });
  assert.deepEqual(sumKnown([5, null]), { value: 5, complete: false });
});
