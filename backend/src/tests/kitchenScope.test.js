import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import mongoose from "mongoose";
import request from "supertest";
import { startDb, clearDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { seedCatalog, stockRow } from "./helpers/fixtures.js";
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
