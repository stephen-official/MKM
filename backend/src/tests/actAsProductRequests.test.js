import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { ProductRequest } from "../models/ProductRequestModel.js";

// A super admin asks for a new product on a kitchen's behalf (Master data › Kitchen requests).
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const a = await createGodown("Kitchen A");
  const b = await createGodown("Kitchen B");
  ctx = { a, b, cookA: await createUser({ role: "user", godownId: a._id }), cookB: await createUser({ role: "user", godownId: b._id }), root: await createUser({ role: "super_admin" }), admin: await createUser({ role: "admin" }) };
});

const as = (actor) => (method, path) => request(app)[method](path).set("Authorization", `Bearer ${actor.token}`);
const acting = (kitchen) => (method, path) => as(ctx.root)(method, path).set("X-Act-As-Kitchen", String(kitchen._id));

test("a super admin requests a product for a kitchen: it is the kitchen's request, done by the admin, and only that kitchen's list shows it", async () => {
  const made = await acting(ctx.a)("post", "/api/product-requests").send({ name: "Jaggery", unitSymbol: "kg", brand: "Any", note: "For sweets" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const saved = await ProductRequest.findById(made.body._id).lean();
  assert.equal(String(saved.godownId), String(ctx.a._id));
  assert.equal(String(saved.userId), String(ctx.root.user._id), "the request names the admin as the one who asked");
  await as(ctx.cookA)("post", "/api/product-requests").send({ name: "Salt" });

  const mine = (await as(ctx.cookA)("get", "/api/product-requests/me")).body;
  assert.deepEqual(mine.map((row) => [row.name, row.doneByAdmin]).sort(), [["Jaggery", true], ["Salt", false]]);
  assert.deepEqual((await as(ctx.cookB)("get", "/api/product-requests/me")).body, [], "another kitchen sees nothing of it");
  const adminList = (await as(ctx.root)("get", "/api/product-requests")).body;
  assert.equal(adminList.find((row) => row.name === "Jaggery").kitchen.name, "Kitchen A");
});

test("an empty name is refused with a message, and without naming a kitchen, or as a plain admin, nothing is made", async () => {
  const empty = await acting(ctx.a)("post", "/api/product-requests").send({ name: "  " });
  assert.equal(empty.status, 400);
  assert.equal(empty.body.code, "VALIDATION");
  assert.equal((await as(ctx.root)("post", "/api/product-requests").send({ name: "Jaggery" })).status, 403);
  assert.equal((await as(ctx.admin)("post", "/api/product-requests").set("X-Act-As-Kitchen", String(ctx.a._id)).send({ name: "Jaggery" })).status, 403);
  assert.equal(await ProductRequest.countDocuments(), 0);
});
