import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import mongoose from "mongoose";
import request from "supertest";
import { startDb, clearDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { consumption, insertRaw, seedCatalog, stockRequest, stockRow, supplyRequest, transfer } from "./helpers/fixtures.js";
import { UsageCorrection, CORRECTION_KINDS } from "../models/UsageCorrectionModel.js";
import { CollaborativePurchaseOrder } from "../models/CollaborativePurchaseOrderModel.js";
import { ProductRequest } from "../models/ProductRequestModel.js";
import { Distribution, Notification } from "../models/FlowModels.js";
import { DeliveryTicket } from "../models/DeliveryTicketModel.js";
import { StockItem } from "../models/InventoryModels.js";
import { StockBatch } from "../models/StockBatchModel.js";

let app;
let north;
let south;
let superAdmin;
let admin;
let cook;

const batch = (godown, item) => StockBatch.create({
  godownId: godown._id, stockItemId: item._id, sourceType: "opening_balance",
  receivedAt: new Date("2026-01-01"), receivedQtyBaseUnit: 5, remainingQtyBaseUnit: 5, unitPrice: 10
});

before(async () => {
  await startDb();
  ({ app } = await import("../app.js"));
});
after(stopDb);

beforeEach(async () => {
  await clearDb();
  north = await createGodown("North Kitchen");
  south = await createGodown("South Kitchen");
  const { items: { Rice: rice } } = await seedCatalog(["Rice"]);
  await stockRow(north, rice, 10);
  await stockRow(south, rice, 20);
  await batch(north, rice);
  await batch(south, rice);
  superAdmin = await createUser({ role: "super_admin" });
  admin = await createUser({ role: "admin" });
  cook = await createUser({ role: "user", godownId: north._id });
});

const stocks = (user, kitchenHeader) => {
  const call = request(app).get("/api/godown-stocks").set("Authorization", `Bearer ${user.token}`);
  return kitchenHeader === undefined ? call : call.set("X-Kitchen-Id", kitchenHeader);
};
const kitchensIn = (body) => body.map((row) => row.godownId.name).sort();

test("a super admin sees every kitchen when no kitchen, or 'all', is chosen", async () => {
  assert.deepEqual(kitchensIn((await stocks(superAdmin)).body), ["North Kitchen", "South Kitchen"]);
  assert.deepEqual(kitchensIn((await stocks(superAdmin, "all")).body), ["North Kitchen", "South Kitchen"]);
});

test("a super admin viewing as one kitchen gets only that kitchen's stock and batches", async () => {
  const response = await stocks(superAdmin, String(south._id));
  assert.equal(response.status, 200);
  assert.deepEqual(kitchensIn(response.body), ["South Kitchen"]);
  const batches = await request(app).get("/api/procurement/stock-batches")
    .set("Authorization", `Bearer ${superAdmin.token}`).set("X-Kitchen-Id", String(south._id));
  assert.equal(batches.status, 200);
  assert.deepEqual(batches.body.map((row) => row.godownId.name), ["South Kitchen"]);
});

test("an unknown or malformed kitchen is refused with a code and message", async () => {
  for (const wanted of [String(new mongoose.Types.ObjectId()), "not-an-id"]) {
    const response = await stocks(superAdmin, wanted);
    assert.equal(response.status, 400);
    assert.equal(response.body.code, "UNKNOWN_KITCHEN");
    assert.ok(response.body.message);
  }
});

test("the header is ignored for an admin and for a kitchen user", async () => {
  const asAdmin = await stocks(admin, String(south._id));
  assert.deepEqual(kitchensIn(asAdmin.body), ["North Kitchen", "South Kitchen"]);
  const asCook = await stocks(cook, String(south._id));
  assert.deepEqual(kitchensIn(asCook.body), ["North Kitchen"]);
  // Not even validated for them: a bad value is not an error.
  assert.equal((await stocks(admin, "not-an-id")).status, 200);
});

test("viewing as one kitchen narrows usage records, requests and corrections", async () => {
  const rice = await StockItem.findOne({ name: "Rice" });
  for (const place of [north, south]) {
    await consumption(place, { date: "2026-10-01", createdAt: new Date(), lines: [[rice, 1]] });
    await stockRequest(place, { createdAt: new Date() });
    await insertRaw(UsageCorrection, [{ godownId: place._id, userId: new mongoose.Types.ObjectId(), kind: CORRECTION_KINDS[0], date: "2026-10-01" }]);
  }
  const get = (path, kitchen) => {
    const call = request(app).get(path).set("Authorization", `Bearer ${superAdmin.token}`);
    return kitchen ? call.set("X-Kitchen-Id", String(kitchen._id)) : call;
  };
  const places = (body) => body.map((row) => (row.godownId?.name ?? row.kitchen?.name)).sort();
  for (const path of ["/api/consumptions", "/api/requests", "/api/usage-corrections"]) {
    assert.equal((await get(path)).body.length, 2, `${path} shows both kitchens`);
    const one = await get(path, south);
    assert.equal(one.status, 200, path);
    assert.deepEqual(places(one.body), ["South Kitchen"], path);
  }
});

test("viewing as one kitchen shows the transfers it sends or receives, and not others", async () => {
  const east = await createGodown("East Kitchen");
  await transfer(north, south, {});
  await transfer(south, north, {});
  await transfer(north, east, {});
  const list = async (kitchen) => {
    const call = request(app).get("/api/transfers").set("Authorization", `Bearer ${superAdmin.token}`);
    return (kitchen ? call.set("X-Kitchen-Id", String(kitchen._id)) : call).then((r) => r.body.length);
  };
  assert.equal(await list(), 3);
  assert.equal(await list(south), 2);
  assert.equal(await list(east), 1);
});

test("viewing as one kitchen shows the shared orders it joined and its supply requests", async () => {
  const rice = await StockItem.findOne({ name: "Rice" });
  const order = (orderNo, kitchens) => insertRaw(CollaborativePurchaseOrder, [{
    orderNo, createdBy: new mongoose.Types.ObjectId(), createdByGodown: kitchens[0]._id,
    contributions: kitchens.map((place) => ({ godownId: place._id, userId: new mongoose.Types.ObjectId(), items: [{ stockItemId: rice._id, qtyBaseUnit: 1 }] }))
  }]);
  await order("CPO-1", [north, south]);
  await order("CPO-2", [north]);
  await supplyRequest(north, {});
  await supplyRequest(south, {});
  const get = (path, kitchen) => {
    const call = request(app).get(path).set("Authorization", `Bearer ${superAdmin.token}`);
    return kitchen ? call.set("X-Kitchen-Id", String(kitchen._id)) : call;
  };
  assert.equal((await get("/api/procurement/collaborative-purchase-orders")).body.items.length, 2);
  assert.equal((await get("/api/procurement/collaborative-purchase-orders", north)).body.items.length, 2);
  assert.equal((await get("/api/procurement/collaborative-purchase-orders", south)).body.items.length, 1);
  assert.equal((await get("/api/indent-requests")).body.length, 2);
  assert.equal((await get("/api/indent-requests", south)).body.length, 1);
});

test("viewing as one kitchen narrows delivery problems, product requests, notifications and distribution logs", async () => {
  const rice = await StockItem.findOne({ name: "Rice" });
  const who = () => new mongoose.Types.ObjectId();
  for (const place of [north, south]) {
    await insertRaw(DeliveryTicket, [{ godownId: place._id }]);
    await insertRaw(ProductRequest, [{ godownId: place._id, userId: who(), name: "Salt" }]);
    await insertRaw(Notification, [{ message: "hi", payload: { godownId: place._id } }]);
  }
  await insertRaw(Distribution, [{ allocations: [{ stockItemId: rice._id, godownId: north._id, qtyBaseUnit: 1 }] }]);
  await insertRaw(Distribution, [{ allocations: [{ stockItemId: rice._id, godownId: south._id, qtyBaseUnit: 1 }] }]);
  const count = async (path, kitchen) => {
    const call = request(app).get(path).set("Authorization", `Bearer ${superAdmin.token}`);
    const res = await (kitchen ? call.set("X-Kitchen-Id", String(kitchen._id)) : call);
    assert.equal(res.status, 200, path);
    return res.body.length;
  };
  for (const path of ["/api/delivery-tickets?status=all", "/api/product-requests", "/api/notifications", "/api/procurement/distributions/logs"]) {
    assert.equal(await count(path), 2, `${path} all`);
    assert.equal(await count(path, south), 1, `${path} one kitchen`);
  }
});
