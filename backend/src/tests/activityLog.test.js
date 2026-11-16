import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { clearDb, startDb, stopDb, syncAllIndexes } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { StockGroup, StockItem, Unit } from "../models/InventoryModels.js";
import { GodownStock } from "../models/FlowModels.js";
import { ActivityLog } from "../models/ActivityLogModel.js";
import { logActivity } from "../modules/activity/activityLogger.js";
import { businessDateOf } from "../executive/params.js";

let app;
let ctx;
before(async () => { await startDb(); ({ app } = await import("../app.js")); await syncAllIndexes(); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const kitchen = await createGodown("Main Kitchen");
  const junior = await createGodown("Junior Kitchen");
  const group = await StockGroup.create({ name: "Grains" });
  const unit = await Unit.create({ name: "Kilogram", symbol: "kg" });
  const rice = await StockItem.create({ name: "Rice", stockGroupId: group._id, unitId: unit._id, pricePerUnit: 50 });
  ctx = {
    kitchen, junior, rice,
    root: await createUser({ role: "super_admin", name: "Anand" }),
    admin: await createUser({ role: "admin" }),
    cook: await createUser({ role: "user", godownId: kitchen._id }),
  };
});

const today = () => businessDateOf(new Date());
const api = (method, who, path, body) => request(app)[method](`/api${path}`).set("Authorization", `Bearer ${ctx[who].token}`).send(body);
const activity = async (headers = {}) => (await request(app).get("/api/activity").query({ from: today(), to: today() }).set("Authorization", `Bearer ${ctx.root.token}`).set(headers)).body.data;
const find = (rows, text) => rows.find((row) => row.summary.includes(text));

test("a log line is written for the person who did it, fills in the kitchen's name, and can never be changed", async () => {
  await logActivity({ actor: ctx.root.user.toObject ? { sub: String(ctx.root.user._id), role: "super_admin" } : { sub: ctx.root.user._id, role: "super_admin" }, area: "stock", action: "stock.test", kitchenId: ctx.kitchen._id, summary: "Did something at {kitchen}" });
  const row = await ActivityLog.findOne();
  assert.equal(row.summary, "Did something at Main Kitchen");
  assert.equal(row.actorName, "Anand");
  await assert.rejects(() => ActivityLog.updateOne({ _id: row._id }, { summary: "changed" }), /append-only/);
  await assert.rejects(() => ActivityLog.deleteMany({}), /append-only/);
  row.summary = "edited";
  await assert.rejects(() => row.save(), /append-only/);
});

test("changes made through the app show up in plain words, newest first", async () => {
  await api("post", "root", "/suppliers", { name: "Kurnool Traders", fssaiLicence: "12345678901234" });
  const stock = await GodownStock.create({ godownId: ctx.kitchen._id, stockItemId: ctx.rice._id, qtyBaseUnit: 12 });
  assert.equal((await api("post", "root", `/procurement/godown-stocks/${stock._id}/threshold`, { thresholdBaseUnit: 3 })).status, 200);
  assert.equal((await api("post", "root", "/procurement/stock-adjustments", { godownId: ctx.kitchen._id, stockItemId: ctx.rice._id, changeBaseUnit: -2, reason: "Spoiled in storage" })).status, 201);
  assert.equal((await api("post", "root", `/products/${ctx.rice._id}/archive`)).status, 409, "a held product cannot be archived, and that is not logged");
  assert.equal((await api("delete", "root", `/procurement/godown-stocks/${stock._id}`)).status, 200);
  await api("put", "root", "/issues/office-contact", { whatsapp: "9876543210" });
  await api("post", "root", "/users", { name: "Meena", email: "meena@example.com", role: "admin" });

  const rows = await activity();
  assert.match(find(rows, "supplier").summary, /Added the supplier Kurnool Traders/);
  assert.match(find(rows, "low-stock level").summary, /Set the low-stock level of Rice at Main Kitchen to 3/);
  assert.match(find(rows, "Adjusted Rice").summary, /Adjusted Rice at Main Kitchen: −2 kg \(12 → 10\)\. Reason: Spoiled in storage/);
  assert.match(find(rows, "Removed the stock record").summary, /Removed the stock record of Rice at Main Kitchen/);
  assert.match(find(rows, "office WhatsApp").summary, /Changed the office WhatsApp number/);
  assert.match(find(rows, "Created the account").summary, /Created the account for Meena \(admin\)/);
  assert.equal(find(rows, "Added the supplier").who.name, "Anand");
  assert.equal(find(rows, "Adjusted Rice").area, "stock");
  assert.equal(find(rows, "Created the account").area, "users");
  assert.equal(find(rows, "archived"), undefined);
  assert.deepEqual(rows.map((row) => row.at), [...rows.map((row) => row.at)].sort().reverse(), "newest first");
});

test("issues, orders and archiving of a free product are merged in from their own records", async () => {
  const issue = (await api("post", "cook", "/issues", { kind: "message", category: "Question", note: "When does the rice order arrive?" })).body;
  await api("post", "root", `/issues/${issue._id}/acknowledge`);
  const order = (await api("post", "cook", "/procurement/collaborative-purchase-orders", { neededIn: "1w", items: [{ stockItemId: ctx.rice._id, qtyBaseUnit: 10 }] })).body;
  await api("post", "root", `/procurement/collaborative-purchase-orders/${order._id}/approve`, {});
  const free = await StockItem.create({ name: "Dal", stockGroupId: ctx.rice.stockGroupId, unitId: ctx.rice.unitId, pricePerUnit: 80 });
  assert.equal((await api("post", "root", `/products/${free._id}/archive`)).status, 200);

  const rows = await activity();
  assert.match(find(rows, "raised Issue #1").summary, /Main Kitchen raised Issue #1 \(Question\)/);
  assert.match(find(rows, "Started looking at Issue #1").summary, /Started looking at Issue #1/);
  assert.ok(find(rows, `Raised ${order.orderNo}`), "the order's own history is read in");
  assert.ok(find(rows, `Approved the whole of ${order.orderNo}`));
  assert.match(find(rows, "Archived the product Dal").summary, /Archived the product Dal/);
  assert.equal(find(rows, "Archived the product Dal").area, "products");
});

test("viewing one kitchen keeps only what concerns it", async () => {
  await api("post", "root", "/procurement/opening-balances", { godownId: ctx.kitchen._id, stockItemId: ctx.rice._id, quantityBaseUnit: 5, effectiveDate: "2020-01-01", reason: "Go-live count" });
  await api("post", "root", "/suppliers", { name: "Anywhere Traders", fssaiLicence: "12345678901234" });
  const all = await activity();
  assert.ok(find(all, "opening balance") && find(all, "Anywhere"));
  const main = await activity({ "X-Kitchen-Id": String(ctx.kitchen._id) });
  assert.ok(find(main, "opening balance"));
  assert.equal(find(main, "Anywhere"), undefined);
  assert.equal((await activity({ "X-Kitchen-Id": String(ctx.junior._id) })).length, 0);
});

test("only the super admin reads it, and the period is checked", async () => {
  const get = (who, query = { from: today(), to: today() }) => request(app).get("/api/activity").query(query).set("Authorization", `Bearer ${ctx[who].token}`);
  assert.equal((await get("admin")).status, 403);
  assert.equal((await get("cook")).status, 403);
  assert.equal((await request(app).get("/api/activity").query({ from: today(), to: today() })).status, 401);
  assert.equal((await get("root", {})).status, 400);
  assert.equal((await get("root", { from: "2026-11-14", to: "2026-11-01" })).body.code, "INVALID_PERIOD");
  const ok = await get("root");
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.meta.period, { from: today(), to: today() });
});
