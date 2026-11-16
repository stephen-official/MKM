import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { seedCatalog } from "./helpers/fixtures.js";
import { Issue } from "../models/IssueModel.js";
import { Counter } from "../models/CounterModel.js";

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
    root: await createUser({ role: "super_admin", name: "Anand" }),
    admin: await createUser({ role: "admin" }),
    cook: await createUser({ role: "user", godownId: main._id, name: "Cook Asha" }),
    cook2: await createUser({ role: "user", godownId: junior._id, name: "Cook Bala" }),
  };
});

const as = (who) => ctx[who].token;
const raise = (who, body) => request(app).post("/api/issues").set("Authorization", `Bearer ${as(who)}`).send(body);
const get = (who, path, headers = {}) => request(app).get(`/api/issues${path}`).set("Authorization", `Bearer ${as(who)}`).set(headers);
const post = (who, path, body = {}) => request(app).post(`/api/issues${path}`).set("Authorization", `Bearer ${as(who)}`).send(body);
const message = (extra = {}) => ({ kind: "message", category: "Question", note: "When does the next rice order arrive?", ...extra });
const damaged = (extra = {}) => ({ kind: "damaged_stock", category: "Spoiled", note: "Two sacks got wet in the store room.", items: [{ stockItemId: String(ctx.items.Rice._id), qtyBaseUnit: 2 }], ...extra });
const equipment = (extra = {}) => ({ kind: "equipment", category: "Fridge or freezer", equipmentName: "Walk-in fridge", note: "It stopped cooling this morning.", ...extra });

test("a kitchen raises all three kinds; each gets a number and the first line of its history", async () => {
  const a = await raise("cook", message());
  const b = await raise("cook", damaged());
  const c = await raise("cook", equipment());
  assert.deepEqual([a.status, b.status, c.status], [201, 201, 201]);
  assert.deepEqual([a.body.number, b.body.number, c.body.number], [1, 2, 3]);
  assert.equal(a.body.status, "open");
  assert.equal(a.body.raisedBy, "Cook Asha");
  assert.equal(a.body.kitchen.name, "Main Kitchen");
  assert.deepEqual(a.body.trail.map((step) => step.action), ["raised"]);
  assert.equal(b.body.items[0].name, "Rice");
  assert.equal(c.body.equipmentName, "Walk-in fridge");
  assert.equal((await Counter.findById("issue")).seq, 3);
});

test("a kitchen sees only its own issues", async () => {
  await raise("cook", message());
  await raise("cook2", message({ note: "Junior kitchen question about the gas." }));
  const mine = await get("cook", "/me");
  assert.equal(mine.body.length, 1);
  assert.equal(mine.body[0].kitchen.name, "Main Kitchen");
});

test("checks what was sent and answers with { code, message }", async () => {
  const code = async (body) => (await raise("cook", body)).body.code;
  assert.equal(await code(message({ kind: "nope" })), "INVALID_KIND");
  assert.equal(await code(message({ category: "Made up" })), "INVALID_CATEGORY");
  assert.equal(await code(message({ category: "Spoiled" })), "INVALID_CATEGORY"); // a damaged-stock reason on a message
  assert.equal(await code(message({ note: "short" })), "NOTE_TOO_SHORT");
  assert.equal(await code(message({ note: "x".repeat(1001) })), "NOTE_TOO_LONG");
  assert.equal(await code(equipment({ equipmentName: " " })), "EQUIPMENT_REQUIRED");
  assert.equal(await code(damaged({ items: [{ stockItemId: "nope", qtyBaseUnit: 1 }] })), "INVALID_ITEM");
  assert.equal(await code(damaged({ items: [{ stockItemId: String(ctx.items.Rice._id), qtyBaseUnit: 0 }] })), "INVALID_QUANTITY");
  assert.equal(await code(damaged({ items: [{ stockItemId: String(ctx.items.Rice._id), qtyBaseUnit: 1 }, { stockItemId: String(ctx.items.Rice._id), qtyBaseUnit: 2 }] })), "DUPLICATE_ITEM");
  assert.equal(await code(damaged({ items: [{ stockItemId: "64b64b64b64b64b64b64b64b", qtyBaseUnit: 1 }] })), "INVALID_ITEM");
  assert.equal(await code(message({ photoUrl: "javascript:alert(1)" })), "INVALID_PHOTO");
  assert.equal(await Issue.countDocuments(), 0);
});

test("only the super admin reads and answers; admins and kitchens are refused", async () => {
  const issue = (await raise("cook", message())).body;
  for (const who of ["admin", "cook"]) {
    assert.equal((await get(who, "")).status, 403);
    assert.equal((await get(who, "/counts")).status, 403);
    assert.equal((await post(who, `/${issue._id}/acknowledge`)).status, 403);
    assert.equal((await post(who, `/${issue._id}/answer`, { answer: "Done" })).status, 403);
  }
  assert.equal((await post("root", `/${issue._id}/acknowledge`)).status, 200);
  assert.equal((await raise("root", message())).status, 403); // the office does not raise issues as a kitchen
  assert.equal((await request(app).get("/api/issues")).status, 401);
});

test("being looked at, then answered: names and words are kept, nobody can answer twice", async () => {
  const issue = (await raise("cook", equipment())).body;
  const ack = await post("root", `/${issue._id}/acknowledge`);
  assert.equal(ack.status, 200);
  assert.equal(ack.body.status, "acknowledged");
  assert.equal(ack.body.acknowledged.by, "Anand");
  const again = await post("root", `/${issue._id}/acknowledge`);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "ALREADY_ACKNOWLEDGED");

  assert.equal((await post("root", `/${issue._id}/answer`, { answer: "  " })).body.code, "ANSWER_REQUIRED");
  assert.equal((await post("root", `/${issue._id}/answer`, { answer: "x".repeat(501) })).body.code, "ANSWER_TOO_LONG");
  const done = await post("root", `/${issue._id}/answer`, { answer: "Technician comes tomorrow at 10." });
  assert.equal(done.status, 200);
  assert.equal(done.body.status, "resolved");
  assert.deepEqual(done.body.answer.text, "Technician comes tomorrow at 10.");
  assert.equal(done.body.answer.by, "Anand");
  assert.deepEqual(done.body.trail.map((step) => step.action), ["raised", "acknowledged", "answered"]);

  const late = await post("root", `/${issue._id}/answer`, { answer: "Second answer" });
  assert.equal(late.status, 409);
  assert.equal(late.body.code, "ALREADY_RESOLVED");
  assert.equal((await post("root", `/${issue._id}/acknowledge`)).body.code, "ALREADY_RESOLVED");

  const mine = (await get("cook", "/me")).body[0];
  assert.equal(mine.status, "resolved");
  assert.equal(mine.answer.text, "Technician comes tomorrow at 10.");
});

test("an issue can be answered straight from open, and an unknown id is a 404", async () => {
  const issue = (await raise("cook", damaged())).body;
  assert.equal((await post("root", `/${issue._id}/answer`, { answer: "Noted. Please bin them." })).body.status, "resolved");
  assert.equal((await post("root", "/64b64b64b64b64b64b64b64b/acknowledge")).status, 404);
  assert.equal((await post("root", "/nope/answer", { answer: "x" })).body.code, "NOT_FOUND");
});

test("the list filters by kind and status; counts cover what is waiting; viewing one kitchen narrows both", async () => {
  const m = (await raise("cook", message())).body;
  await raise("cook", damaged());
  await raise("cook2", equipment());
  await post("root", `/${m._id}/answer`, { answer: "It arrives Monday." });

  assert.equal((await get("root", "")).body.length, 3);
  assert.equal((await get("root", "?kind=message")).body.length, 1);
  assert.equal((await get("root", "?status=waiting")).body.length, 2);
  assert.equal((await get("root", "?status=resolved")).body.length, 1);
  assert.equal((await get("root", "?status=waiting&kind=message")).body.length, 0);

  const counts = (await get("root", "/counts")).body;
  assert.deepEqual(counts.counts, { damaged_stock: 1, message: 0, equipment: 1 });
  assert.equal(counts.waiting, 2);
  assert.ok(counts.oldestWaitingAt);

  const header = { "X-Kitchen-Id": String(ctx.junior._id) };
  assert.equal((await get("root", "", header)).body.length, 1);
  assert.deepEqual((await get("root", "/counts", header)).body.counts, { damaged_stock: 0, message: 0, equipment: 1 });
  assert.equal((await get("root", "", { "X-Kitchen-Id": "all" })).body.length, 3);
});

test("a kitchen uploads one photo and can attach it; others cannot upload", async () => {
  const jpeg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
  const up = await request(app).post("/api/issues/photos").set("Authorization", `Bearer ${as("cook")}`).attach("photo", jpeg, { filename: "a.jpg", contentType: "image/jpeg" });
  assert.equal(up.status, 201);
  assert.match(up.body.url, /\/uploads\/issues\//);
  const made = await raise("cook", message({ photoUrl: up.body.url }));
  assert.equal(made.status, 201);
  assert.equal(made.body.photoUrl, up.body.url);
  const noFile = await request(app).post("/api/issues/photos").set("Authorization", `Bearer ${as("cook")}`);
  assert.equal(noFile.body.code, "PHOTO_REQUIRED");
  const forbidden = await request(app).post("/api/issues/photos").set("Authorization", `Bearer ${as("root")}`).attach("photo", jpeg, { filename: "a.jpg", contentType: "image/jpeg" });
  assert.equal(forbidden.status, 403);
});
