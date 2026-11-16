import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createUser } from "./helpers/auth.js";
import { consumption, kitchen, seedCatalog, transfer } from "./helpers/fixtures.js";

let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const { items } = await seedCatalog(["Rice"]);
  const main = await kitchen("Main Kitchen");
  const junior = await kitchen("Junior Kitchen");
  const senior = await kitchen("Senior Kitchen");
  await consumption(main, { date: "2026-11-10", createdAt: "2026-11-10T05:00:00Z", lines: [[items.Rice, 4, 48]] });
  await consumption(junior, { date: "2026-11-10", createdAt: "2026-11-10T06:00:00Z", lines: [[items.Rice, 2, 24]] });
  await transfer(main, junior, { createdAt: "2026-11-11T05:00:00Z" });
  await transfer(junior, senior, { createdAt: "2026-11-12T05:00:00Z" });
  ctx = { main, junior, senior, root: await createUser({ role: "super_admin" }), admin: await createUser({ role: "admin" }) };
});

const get = (actor, kitchenId) => {
  const req = request(app).get("/api/transactions").query({ from: "2026-11-01", to: "2026-11-30" }).set("Authorization", `Bearer ${actor.token}`);
  if (kitchenId) req.set("X-Kitchen-Id", String(kitchenId));
  return req;
};
const summary = (res) => res.body.data.map((row) => `${row.kind}:${row.kitchens.map((k) => k.name).join("+")}`).sort();

test("a super admin viewing one kitchen sees its usage and transfers either way, nothing else", async () => {
  const all = await get(ctx.root);
  assert.equal(all.body.data.length, 4);
  const main = await get(ctx.root, ctx.main._id);
  assert.deepEqual(summary(main), ["transfer:Main Kitchen+Junior Kitchen", "usage:Main Kitchen"]);
  const junior = await get(ctx.root, ctx.junior._id);
  assert.deepEqual(summary(junior), ["transfer:Junior Kitchen+Senior Kitchen", "transfer:Main Kitchen+Junior Kitchen", "usage:Junior Kitchen"]);
});

test("\"all\" shows everything, and the header means nothing to a plain admin", async () => {
  assert.equal((await get(ctx.root, "all")).body.data.length, 4);
  assert.equal((await get(ctx.admin, ctx.main._id)).body.data.length, 4);
});

test("an unknown kitchen is refused", async () => {
  const res = await get(ctx.root, "64b64b64b64b64b64b64b64b");
  assert.equal(res.status, 400);
  assert.equal(res.body.code, "UNKNOWN_KITCHEN");
});
