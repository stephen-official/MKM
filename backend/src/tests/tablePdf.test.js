import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import request from "supertest";
import { startDb, clearDb, stopDb } from "./helpers/db.js";
import { createGodown, createUser } from "./helpers/auth.js";
import { MAX_PDF_ROWS, cellText, parseTablePdfRequest, tablePdfFileName } from "../exports/tablePdf.js";

let app;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
beforeEach(clearDb);
after(stopDb);

const table = (overrides = {}) => ({
  title: "Store orders",
  exportedAt: "2026-11-16T08:35:00.000Z",
  filters: [{ label: "Kitchen", value: "Junior" }],
  columns: [{ label: "Item", type: "text" }, { label: "Qty", type: "number" }, { label: "Cost", type: "money" }],
  rows: [["Rice", 5, 1234567.5], ["Dal", "", 0]],
  ...overrides
});
const post = (token, body) => request(app).post("/api/exports/table-pdf").set("Authorization", `Bearer ${token}`).send(body);

test("cells print with Indian grouping and the rupee sign", () => {
  assert.equal(cellText(1234567.5, "money"), "₹12,34,567.50");
  assert.equal(cellText(1234.5, "number"), "1,234.5");
  assert.equal(cellText(null, "money"), "");
  assert.equal(cellText("Rice", "text"), "Rice");
});

test("file name reads Title_Date_MKM.pdf", () => {
  assert.equal(tablePdfFileName("Store orders / ongoing", new Date("2026-11-16T08:35:00Z")), "Store-orders-ongoing_16-Nov-2026_MKM.pdf");
});

test("an admin gets a PDF", async () => {
  const { token } = await createUser({ role: "admin" });
  const res = await post(token, table()).buffer(true).parse((r, cb) => { const c = []; r.on("data", (d) => c.push(d)); r.on("end", () => cb(null, Buffer.concat(c))); });
  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /application\/pdf/);
  assert.match(res.headers["content-disposition"], /Store-orders_\d\d-\w{3}-\d{4}_MKM\.pdf/);
  assert.equal(res.body.subarray(0, 5).toString(), "%PDF-");
});

test("a table bigger than the old 100kb body limit still goes through", async () => {
  const { token } = await createUser({ role: "admin" });
  const rows = Array.from({ length: 2500 }, (_, i) => [`Item number ${i} with a long description to add weight`, i, i]);
  const res = await post(token, table({ rows }));
  assert.equal(res.status, 200);
});

test("wrong people and bad tables are refused with { code, message }", async () => {
  const noToken = await request(app).post("/api/exports/table-pdf").send(table());
  assert.equal(noToken.status, 401);
  const godown = await createGodown("Junior Kitchen");
  const { token: kitchenToken } = await createUser({ role: "user", godownId: godown._id });
  assert.equal((await post(kitchenToken, table())).status, 403);

  const { token } = await createUser({ role: "admin" });
  const tooMany = await post(token, table({ rows: Array.from({ length: MAX_PDF_ROWS + 1 }, () => ["a", 1, 1]) }));
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.code, "TOO_MANY_ROWS");
  assert.match(tooMany.body.message, /Excel/);
  const ragged = await post(token, table({ rows: [["only one"]] }));
  assert.equal(ragged.status, 400);
  assert.equal(ragged.body.code, "INVALID_EXPORT");
  assert.equal((await post(token, table({ title: " " }))).body.code, "INVALID_EXPORT");
  assert.equal((await post(token, table({ columns: [] }))).body.code, "INVALID_EXPORT");
});

test("parse cleans titles, types and a bad date", () => {
  const ok = parseTablePdfRequest(table({ exportedAt: "nonsense", columns: [{ label: "A", type: "weird" }], rows: [["x"]] }));
  assert.equal(ok.columns[0].type, "text");
  assert.ok(ok.exportedAt instanceof Date && !Number.isNaN(ok.exportedAt.getTime()));
});

test("an empty table still makes a PDF", async () => {
  const { token } = await createUser({ role: "super_admin" });
  assert.equal((await post(token, table({ rows: [] }))).status, 200);
});
