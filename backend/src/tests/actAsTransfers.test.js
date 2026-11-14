import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { seedCatalog, stockRow, transfer } from "./helpers/fixtures.js";
import { GodownStock, Transfer } from "../models/FlowModels.js";

// A super admin accepts or rejects a pending transfer for the kitchen it was sent to (Store › History › Transfers).
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const { items } = await seedCatalog(["Rice"]);
  const a = await createGodown("Source");
  const b = await createGodown("Destination");
  ctx = { a, b, rice: items.Rice, stockA: await stockRow(a, items.Rice, 20), root: await createUser({ role: "super_admin" }) };
  // The fixture's transfer has no lines, so give it one (insertRaw keeps what it is given).
  const pending = await transfer(a, b, {});
  await Transfer.updateOne({ _id: pending._id }, { $set: { items: [{ stockItemId: items.Rice._id, qtyBaseUnit: 3 }] } });
  ctx.transfer = pending;
});

const acting = (kitchen, action, key) => {
  const call = request(app).post(`/api/user-transfers/${ctx.transfer._id}/${action}`).set("Authorization", `Bearer ${ctx.root.token}`).set("X-Act-As-Kitchen", String(kitchen._id));
  return key ? call.set("Idempotency-Key", key) : call;
};
const qty = async (kitchen) => Number((await GodownStock.findOne({ godownId: kitchen._id }).lean())?.qtyBaseUnit || 0);

test("accepting for the destination kitchen moves the stock once, even if the request is repeated", async () => {
  const first = await acting(ctx.b, "accept", "admin-accept-1").send({});
  const retry = await acting(ctx.b, "accept", "admin-accept-1").send({});
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(retry.status, 200);
  assert.equal(await qty(ctx.a), 17);
  assert.equal(await qty(ctx.b), 3);
  const saved = await Transfer.findById(ctx.transfer._id).lean();
  assert.equal(saved.status, "accepted");
  assert.equal(String(saved.acceptedBy), String(ctx.root.user._id), "the transfer names the admin as the one who accepted");
});

test("rejecting for the destination kitchen moves nothing, and a rejected transfer cannot then be accepted", async () => {
  const rejected = await acting(ctx.b, "reject").send({});
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.equal((await Transfer.findById(ctx.transfer._id).lean()).status, "rejected");
  const late = await acting(ctx.b, "accept").send({});
  assert.ok(late.status >= 400, `got ${late.status}`);
  assert.equal(await qty(ctx.a), 20);
  assert.equal(await qty(ctx.b), 0);
});

test("acting for the wrong kitchen, or with too little stock at the source, changes nothing", async () => {
  const wrong = await acting(ctx.a, "accept").send({});
  assert.ok(wrong.status >= 400, `got ${wrong.status}`);
  assert.equal((await Transfer.findById(ctx.transfer._id).lean()).status, "pending");
  await GodownStock.updateOne({ godownId: ctx.a._id }, { $set: { qtyBaseUnit: 1 } });
  const short = await acting(ctx.b, "accept").send({});
  assert.ok(short.status >= 400, `got ${short.status}`);
  assert.equal(await qty(ctx.a), 1);
  assert.equal(await qty(ctx.b), 0);
  assert.equal((await Transfer.findById(ctx.transfer._id).lean()).status, "pending");
});
