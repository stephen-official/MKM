import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { seedCatalog, stockRow } from "./helpers/fixtures.js";
import { Consumption, GodownStock } from "../models/FlowModels.js";
import { NoUsageDay } from "../models/NoUsageDayModel.js";
import { businessDateOf } from "../executive/params.js";

// A super admin records usage, or marks a no-usage day, for a kitchen (Store › History).
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const { items } = await seedCatalog(["Rice"]);
  const a = await createGodown("Kitchen A");
  const b = await createGodown("Kitchen B");
  ctx = {
    a, b, rice: items.Rice,
    stockA: await stockRow(a, items.Rice, 20), stockB: await stockRow(b, items.Rice, 9),
    root: await createUser({ role: "super_admin" }), admin: await createUser({ role: "admin" })
  };
});

const today = businessDateOf(new Date());
const call = (actor, method, path) => request(app)[method](path).set("Authorization", `Bearer ${actor.token}`);
const qty = async (row) => (await GodownStock.findById(row._id)).qtyBaseUnit;

test("a super admin records usage for the kitchen named in the body: its stock goes down, once even if the request is repeated, and nobody else's", async () => {
  const body = { godownId: ctx.a._id, date: today, items: [{ stockRecordId: ctx.stockA._id, qtyBaseUnit: 3 }] };
  const first = await call(ctx.root, "post", "/api/consumptions").set("Idempotency-Key", "admin-use-1").send(body);
  const retry = await call(ctx.root, "post", "/api/consumptions").set("Idempotency-Key", "admin-use-1").send(body);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.deepEqual(retry.body, first.body);
  assert.equal(await qty(ctx.stockA), 17);
  assert.equal(await qty(ctx.stockB), 9, "another kitchen is untouched");
  const record = await Consumption.findOne({ godownId: ctx.a._id }).lean();
  assert.equal(String(record.userId), String(ctx.root.user._id), "the record names the admin as the doer");
  assert.equal(await Consumption.countDocuments(), 1);
});

test("more than is in stock is refused and changes nothing", async () => {
  const res = await call(ctx.root, "post", "/api/consumptions").send({ godownId: ctx.a._id, date: today, items: [{ stockRecordId: ctx.stockA._id, qtyBaseUnit: 21 }] });
  assert.equal(res.status, 400);
  assert.equal(await qty(ctx.stockA), 20);
  assert.equal(await Consumption.countDocuments(), 0);
});

test("a super admin marks a no-usage day for a kitchen, which then refuses usage on that day", async () => {
  const mark = await call(ctx.root, "post", "/api/usage-days/none").set("X-Act-As-Kitchen", String(ctx.a._id)).send({ date: today, reason: "holiday", note: "Diwali" });
  assert.equal(mark.status, 201, JSON.stringify(mark.body));
  const saved = await NoUsageDay.findOne({ godownId: ctx.a._id, date: today }).lean();
  assert.equal(saved.reason, "holiday");
  assert.equal(String(saved.createdBy), String(ctx.root.user._id), "the mark names the admin as the doer");
  assert.equal(await NoUsageDay.countDocuments({ godownId: ctx.b._id }), 0);

  const blocked = await call(ctx.root, "post", "/api/consumptions").send({ godownId: ctx.a._id, date: today, items: [{ stockRecordId: ctx.stockA._id, qtyBaseUnit: 1 }] });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, "DAY_CLOSED");
  assert.equal(await qty(ctx.stockA), 20);
});

test("without naming a kitchen the no-usage job is turned away, and so is an admin", async () => {
  assert.equal((await call(ctx.root, "post", "/api/usage-days/none").send({ date: today, reason: "closed" })).status, 403);
  assert.equal((await call(ctx.admin, "post", "/api/usage-days/none").set("X-Act-As-Kitchen", String(ctx.a._id)).send({ date: today, reason: "closed" })).status, 403);
  assert.equal(await NoUsageDay.countDocuments(), 0);
});
