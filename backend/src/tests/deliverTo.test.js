import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import ExcelJS from "exceljs";
import request from "supertest";
import { startDb, clearDb, stopDb } from "./helpers/db.js";
import { createUser } from "./helpers/auth.js";
import { kitchen, seedCatalog, stockRow } from "./helpers/fixtures.js";
import { deliverToText, readDeliverTo } from "../exports/deliverTo.js";
import { buildExportReport } from "../executive/exportCommon.js";
import { buildExcelWorkbook } from "../executive/excelExport.js";
import { pdfBlocks } from "../executive/pdfExport.js";
import { OFFICE_SETTING_ID, OfficeSetting } from "../models/OfficeSettingModel.js";

// The delivery address (Settings › Office contact) is printed as "Deliver to: …" at the top of every export (2026-11-24).
let app;
let f;
before(async () => { await startDb(); ({ app } = await import("../app.js")); });
after(stopDb);
beforeEach(async () => {
  await clearDb();
  const { items } = await seedCatalog(["Rice"]);
  const A = await kitchen("Main Kitchen");
  await stockRow(A, items.Rice, 10, 20);
  f = { items, A, superAdmin: await createUser({ role: "super_admin" }), admin: await createUser({ role: "admin" }) };
});

const saveAddress = (deliveryAddress) => OfficeSetting.updateOne({ _id: OFFICE_SETTING_ID }, { $set: { deliveryAddress } }, { upsert: true });
const binary = (res, cb) => { const c = []; res.on("data", (d) => c.push(d)); res.on("end", () => cb(null, Buffer.concat(c))); };
const report = () => buildExportReport({ from: "2026-10-01", to: "2026-10-10" }, { now: new Date("2026-10-13T06:00:00Z") });

test("the address prints on one line; nothing when none is saved", async () => {
  assert.equal(deliverToText("Montessori Campus,\n  Gate 2\nKurnool "), "Deliver to: Montessori Campus, Gate 2, Kurnool");
  assert.equal(deliverToText("  "), "");
  assert.equal(await readDeliverTo(), "");
  await saveAddress("Gate 2\nKurnool");
  assert.equal(await readDeliverTo(), "Deliver to: Gate 2, Kurnool");
});

test("the executive report's Excel and PDF carry it under the title, and leave it out when none is saved", async () => {
  const without = await report();
  assert.equal(without.meta.deliverTo, "");
  assert.ok(!pdfBlocks(without).some((b) => String(b.text).startsWith("Deliver to")));

  await saveAddress("Montessori Campus, Kurnool");
  const withIt = await report();
  const blocks = pdfBlocks(withIt);
  assert.deepEqual(blocks[1], { type: "meta", text: "Deliver to: Montessori Campus, Kurnool" });
  const wb = buildExcelWorkbook(withIt);
  assert.equal(wb.getWorksheet("Summary").getRow(2).getCell(1).value, "Deliver to: Montessori Campus, Kurnool");
});

test("the table PDF and the product PDF still come out with an address saved", async () => {
  await saveAddress("Montessori Campus, Kurnool");
  const table = await request(app).post("/api/exports/table-pdf").set("Authorization", `Bearer ${f.admin.token}`)
    .send({ title: "Stock", columns: [{ label: "Item" }], rows: [["Rice"]] }).buffer(true).parse(binary);
  assert.equal(table.status, 200);
  assert.equal(table.body.subarray(0, 5).toString(), "%PDF-");
  const products = await request(app).get("/api/products/export/pdf").set("Authorization", `Bearer ${f.admin.token}`).buffer(true).parse(binary);
  assert.equal(products.status, 200);
  assert.equal(products.body.subarray(0, 5).toString(), "%PDF-");
});

test("the product ledger's Excel puts it on top and moves the headings down one row", async () => {
  await saveAddress("Montessori Campus, Kurnool");
  const res = await request(app).get(`/api/product-ledger/${f.items.Rice._id}/export/excel`).query({ godownId: String(f.A._id) }).set("Authorization", `Bearer ${f.superAdmin.token}`).buffer(true).parse(binary);
  assert.equal(res.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body);
  const sheet = wb.getWorksheet("Product Ledger");
  assert.equal(sheet.getRow(1).getCell(1).value, "Deliver to: Montessori Campus, Kurnool");
  assert.equal(sheet.getRow(2).getCell(1).value, "Date");
  assert.equal(sheet.getRow(2).font.bold, true);
});
