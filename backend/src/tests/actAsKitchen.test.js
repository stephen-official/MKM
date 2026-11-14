import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import mongoose from "mongoose";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { seedCatalog, stockRow } from "./helpers/fixtures.js";
import { GodownStock, Transfer } from "../models/FlowModels.js";

let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const { items } = await seedCatalog(["Rice"]);
  const a = await createGodown("Source");
  const b = await createGodown("Destination");
  const c = await createGodown("Bystander");
  ctx = {
    a, b, c, rice: items.Rice,
    stockA: await stockRow(a, items.Rice, 20), stockC: await stockRow(c, items.Rice, 7),
    cookA: await createUser({ role: "user", godownId: a._id }),
    admin: await createUser({ role: "admin" }), root: await createUser({ role: "super_admin" })
  };
});

const as = (actor, kitchen) => (method, path) => {
  const call = request(app)[method](path).set("Authorization", `Bearer ${actor.token}`);
  return kitchen === undefined ? call : call.set("X-Act-As-Kitchen", String(kitchen));
};
const qty = async (row) => (await GodownStock.findById(row._id)).qtyBaseUnit;

test("a super admin acting for a kitchen does its job through the kitchen's own code, and stock moves in the right places", async () => {
  const send = await as(ctx.root, ctx.a._id)("post", "/api/user-transfers").send({ toGodownId: ctx.b._id, items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 3 }] });
  assert.equal(send.status, 201, JSON.stringify(send.body));
  const transfer = await Transfer.findById(send.body._id);
  assert.equal(String(transfer.fromGodownId), String(ctx.a._id));
  assert.equal(String(transfer.createdBy), String(ctx.root.user._id), "the record names the admin as the doer");

  const accept = await as(ctx.root, ctx.b._id)("post", `/api/user-transfers/${transfer._id}/accept`).send({});
  assert.equal(accept.status, 200, JSON.stringify(accept.body));
  assert.equal(await qty(ctx.stockA), 17);
  assert.equal((await GodownStock.findOne({ godownId: ctx.b._id })).qtyBaseUnit, 3);
  assert.equal(await qty(ctx.stockC), 7, "a kitchen that was not named is untouched");
});

test("no kitchen named leaves a super admin turned away as before; a bad or switched-off kitchen is refused with a code", async () => {
  const body = { toGodownId: ctx.b._id, items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 1 }] };
  for (const missing of [undefined, "", "all"]) {
    assert.equal((await as(ctx.root, missing)("post", "/api/user-transfers").send(body)).status, 403, `header ${JSON.stringify(missing)}`);
  }
  const off = await createGodown("Closed", { active: false });
  for (const wanted of [new mongoose.Types.ObjectId(), "not-an-id", off._id]) {
    const response = await as(ctx.root, wanted)("post", "/api/user-transfers").send(body);
    assert.equal(response.status, 400, String(wanted));
    assert.equal(response.body.code, "UNKNOWN_KITCHEN");
    assert.ok(response.body.message);
  }
  assert.equal(await Transfer.countDocuments(), 0);
});

test("the header changes nothing for an admin or a kitchen user, and nothing off the kitchen-only routes", async () => {
  const body = { toGodownId: ctx.b._id, items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 1 }] };
  assert.equal((await as(ctx.admin, ctx.a._id)("post", "/api/user-transfers").send(body)).status, 403, "an admin is still not a kitchen");
  // A kitchen user naming another kitchen still acts as their own.
  const own = await as(ctx.cookA, ctx.c._id)("post", "/api/user-transfers").send(body);
  assert.equal(own.status, 201, JSON.stringify(own.body));
  assert.equal(String((await Transfer.findById(own.body._id)).fromGodownId), String(ctx.a._id));
  // Off the allowlist the super admin stays a super admin: every kitchen's stock, and no usage corrections.
  const stocks = await as(ctx.root, ctx.a._id)("get", "/api/godown-stocks");
  assert.equal(stocks.body.length, 2);
  assert.equal((await as(ctx.root, ctx.a._id)("post", "/api/usage-corrections").send({})).status, 403);
});
