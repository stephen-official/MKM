import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { User } from "../models/User.js";

let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const main = await createGodown("Main Kitchen");
  const junior = await createGodown("Junior Kitchen");
  ctx = {
    root: await createUser({ role: "super_admin", name: "Anand" }),
    admin: await createUser({ role: "admin" }),
    cook: await createUser({ role: "user", godownId: main._id, name: "Cook Asha" }),
    cook2: await createUser({ role: "user", godownId: junior._id, name: "Cook Bala" }),
  };
  await User.updateOne({ _id: ctx.cook.user._id }, { phone: "+919876543210" });
});

const call = (method, who, path, body) => request(app)[method](`/api/issues${path}`).set("Authorization", `Bearer ${ctx[who].token}`).send(body);
const raise = async (who = "cook") => (await call("post", who, "", { kind: "message", category: "Question", note: "When does the next rice order arrive?" })).body;

test("the office number: a kitchen reads it, only the super admin sets it, numbers are tidied or refused", async () => {
  assert.deepEqual((await call("get", "cook", "/office-contact")).body, { whatsapp: "" });
  assert.equal((await call("put", "root", "/office-contact", { whatsapp: "98765 43210" })).body.whatsapp, "+919876543210");
  assert.deepEqual((await call("get", "cook", "/office-contact")).body, { whatsapp: "+919876543210" });
  assert.equal((await call("get", "root", "/office-contact")).status, 200);
  const bad = await call("put", "root", "/office-contact", { whatsapp: "12345" });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, "INVALID_PHONE");
  assert.equal((await call("put", "admin", "/office-contact", { whatsapp: "9876543210" })).status, 403);
  assert.equal((await call("put", "cook", "/office-contact", { whatsapp: "9876543210" })).status, 403);
  // Admins read it too since 2026-11-21 (with the delivery address, for the supplier sheets); they still cannot change it.
  assert.equal((await call("get", "admin", "/office-contact")).status, 200);
  assert.equal((await call("put", "root", "/office-contact", { whatsapp: "" })).body.whatsapp, "");
});

test("the delivery address: the super admin sets it, admins read it, kitchens never get it", async () => {
  await call("put", "root", "/office-contact", { whatsapp: "98765 43210" });
  const saved = await call("put", "root", "/office-contact", { deliveryAddress: "  Montessori Campus, Kurnool  " });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body, { whatsapp: "+919876543210", deliveryAddress: "Montessori Campus, Kurnool" }, "the number is kept");
  assert.deepEqual((await call("get", "admin", "/office-contact")).body, { whatsapp: "+919876543210", deliveryAddress: "Montessori Campus, Kurnool" });
  assert.deepEqual((await call("get", "cook", "/office-contact")).body, { whatsapp: "+919876543210" });
  assert.equal((await call("put", "admin", "/office-contact", { deliveryAddress: "X" })).status, 403);
  assert.equal((await call("put", "root", "/office-contact", { deliveryAddress: "x".repeat(301) })).status, 400);
});

test("a kitchen records telling the office once, for its own issue only", async () => {
  const issue = await raise();
  assert.equal(issue.sent.kitchenRaised, null);
  const first = await call("post", "cook", `/${issue._id}/whatsapp`, { stage: "raised" });
  assert.equal(first.status, 200);
  assert.equal(first.body.sent.kitchenRaised.by, "Cook Asha");
  const again = await call("post", "cook", `/${issue._id}/whatsapp`, { stage: "raised" });
  assert.equal(again.body.sent.kitchenRaised.at, first.body.sent.kitchenRaised.at);
  assert.equal((await call("post", "cook2", `/${issue._id}/whatsapp`, { stage: "raised" })).status, 404);
  assert.equal((await call("post", "cook", `/${issue._id}/whatsapp`, { stage: "answered" })).body.code, "INVALID_STAGE");
  assert.equal((await call("post", "admin", `/${issue._id}/whatsapp`, {})).status, 403);
  assert.equal((await call("get", "cook", "/me")).body[0].sent.kitchenRaised.by, "Cook Asha");
});

test("the office tells the kitchen it was seen, then the answer; each once, in the right order", async () => {
  const issue = await raise();
  const list = (await call("get", "root", "")).body;
  assert.equal(list[0].raisedByPhone, "+919876543210");
  assert.equal((await call("post", "root", `/${issue._id}/whatsapp`, { stage: "answered" })).body.code, "NOT_ANSWERED");
  const seen = await call("post", "root", `/${issue._id}/whatsapp`, { stage: "raised" });
  assert.equal(seen.body.sent.officeRaised.by, "Anand");
  await call("post", "root", `/${issue._id}/answer`, { answer: "It arrives on Monday." });
  assert.equal((await call("post", "root", `/${issue._id}/whatsapp`, { stage: "answered" })).body.sent.officeAnswered.by, "Anand");
  const blocked = await call("post", "root", `/${issue._id}/whatsapp`, { stage: "raised" });
  assert.equal(blocked.body.code, "ALREADY_RESOLVED");
  assert.equal((await call("post", "root", "/nope/whatsapp", { stage: "raised" })).body.code, "NOT_FOUND");
  const mine = (await call("get", "cook", "/me")).body[0];
  assert.equal(mine.sent.officeAnswered.by, "Anand");
  assert.equal(mine.raisedByPhone, "");
});
