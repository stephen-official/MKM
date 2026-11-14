import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { CollaborativePurchaseOrder } from "../models/CollaborativePurchaseOrderModel.js";

// A super admin joins a shared order for a kitchen, or takes the kitchen off it (Store › Orders).
let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const a = await createGodown("Kitchen A");
  const b = await createGodown("Kitchen B");
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  const rice = await StockItem.create({ name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 50 });
  ctx = { a, b, rice, cookA: await createUser({ role: "user", godownId: a._id }), root: await createUser({ role: "super_admin" }), admin: await createUser({ role: "admin" }) };
  ctx.order = (await call(ctx.cookA, "post", "/").send({ neededIn: "1w", items: [{ stockItemId: rice._id, qtyBaseUnit: 10 }] })).body;
});

const call = (actor, method, path) => request(app)[method](`/api/procurement/collaborative-purchase-orders${path}`).set("Authorization", `Bearer ${actor.token}`);
const acting = (kitchen) => (method, path) => call(ctx.root, method, path).set("X-Act-As-Kitchen", String(kitchen._id));
const shares = async () => (await CollaborativePurchaseOrder.findById(ctx.order._id).lean()).contributions;

test("a super admin joins an open order for a kitchen, once, and the share names the admin as the one who added it", async () => {
  const items = [{ stockItemId: ctx.rice._id, qtyBaseUnit: 4 }];
  const joined = await acting(ctx.b)("post", `/${ctx.order._id}/contributions`).send({ items });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const mine = (await shares()).find((share) => String(share.godownId) === String(ctx.b._id));
  assert.equal(mine.items[0].qtyBaseUnit, 4);
  assert.equal(String(mine.userId), String(ctx.root.user._id));
  const again = await acting(ctx.b)("post", `/${ctx.order._id}/contributions`).send({ items });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "ALREADY_JOINED");
});

test("a super admin takes a kitchen off the order, but the kitchen that opened it must stay", async () => {
  await acting(ctx.b)("post", `/${ctx.order._id}/contributions`).send({ items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 4 }] });
  const left = await acting(ctx.b)("delete", `/${ctx.order._id}/contributions/me`);
  assert.equal(left.status, 200, JSON.stringify(left.body));
  assert.deepEqual((await shares()).map((share) => String(share.godownId)), [String(ctx.a._id)]);
  const opener = await acting(ctx.a)("delete", `/${ctx.order._id}/contributions/me`);
  assert.equal(opener.status, 409);
  assert.equal((await shares()).length, 1);
});

test("without naming a kitchen, or as a plain admin, nothing changes", async () => {
  const items = [{ stockItemId: ctx.rice._id, qtyBaseUnit: 4 }];
  assert.equal((await call(ctx.root, "post", `/${ctx.order._id}/contributions`).send({ items })).status, 403);
  assert.equal((await call(ctx.admin, "post", `/${ctx.order._id}/contributions`).set("X-Act-As-Kitchen", String(ctx.b._id)).send({ items })).status, 403);
  assert.equal((await shares()).length, 1);
});
