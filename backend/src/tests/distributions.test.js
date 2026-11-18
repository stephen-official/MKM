import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import mongoose from "mongoose";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { distribution, purchaseOrder, seedCatalog } from "./helpers/fixtures.js";
import { Distribution } from "../models/FlowModels.js";

// Old buying-list distributions can no longer be created (removed 2026-11-18); their records stay readable.
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const { items } = await seedCatalog(["Rice", "Dal"]);
  const kitchen = await createGodown("Destination");
  ctx = {
    kitchen, items,
    po: await purchaseOrder("2026-10-01T05:00:00Z", [[items.Rice, 20, 12]], { status: "distributed" }),
    admin: await createUser({ role: "admin" }), cook: await createUser({ role: "user", godownId: kitchen._id }),
  };
});
const call = (actor, method, path) => request(app)[method](`/api/procurement/distributions${path}`).set("Authorization", `Bearer ${actor.token}`);

test("old distributions stay readable as logs and details", async () => {
  const created = await distribution("2026-10-02T05:00:00Z", [[ctx.kitchen, ctx.items.Rice, 5, 12]], { purchaseOrderId: ctx.po._id });
  const logs = await call(ctx.admin, "get", "/logs");
  assert.equal(logs.status, 200);
  assert.equal(logs.body[0]._id, String(created._id));
  const details = await call(ctx.admin, "get", `/${created._id}/details`);
  assert.deepEqual(details.body, { distributionId: String(created._id), logs: [{ itemId: String(ctx.items.Rice._id), itemName: "Rice", destination: "Destination", quantity: 5 }] });
});

test("leftovers list only remaining positive quantities", async () => {
  await Distribution.create({ leftovers: [{ stockItemId: ctx.items.Rice._id, qtyBaseUnit: 0 }] });
  const kept = await Distribution.create({ leftovers: [{ stockItemId: ctx.items.Rice._id, qtyBaseUnit: 5 }] });
  const leftovers = await call(ctx.admin, "get", "/leftovers");
  assert.equal(leftovers.body.length, 1);
  assert.equal(leftovers.body[0].qtyBaseUnit, 5);
  assert.equal(leftovers.body[0].distributionId, String(kept._id));
});

test("creating a distribution is gone", async () => {
  const allocation = { godownId: ctx.kitchen._id, stockItemId: ctx.items.Rice._id, qtyBaseUnit: 5, unitPrice: 12 };
  assert.equal((await call(ctx.admin, "post", "").send({ purchaseOrderId: ctx.po._id, allocations: [allocation] })).status, 404);
  assert.equal(await Distribution.countDocuments(), 0);
});

test("distribution endpoints remain admin-only and missing details retain their 404 shape", async () => {
  for (const path of ["/logs", "/leftovers", `/${new mongoose.Types.ObjectId()}/details`]) {
    assert.equal((await call(ctx.cook, "get", path)).status, 403);
  }
  const missing = await call(ctx.admin, "get", `/${new mongoose.Types.ObjectId()}/details`);
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { message: "Log not found" });
});
