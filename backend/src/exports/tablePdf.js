import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { contentDisposition, formatGeneratedAt } from "../executive/exportCommon.js";

// The generic "Export as PDF" for any admin list. The browser describes the table once (title, filters, columns, rows; see
// admin-web/src/tableExport.js buildPdfRequest) and this draws it: A4 (landscape when there are more than 6 columns), title,
// "Deliver to: …" (the saved delivery address, exports/deliverTo.js), "Exported ...", filters, row count, a striped table whose header repeats on every page, and "Page N of M". Inter has the
// rupee sign. Keep MAX_PDF_ROWS in step with admin-web tableExport.js.
const asset = (path) => fileURLToPath(new URL(`../assets/${path}`, import.meta.url));
const FONTS = { regular: asset("fonts/Inter-Regular.ttf"), medium: asset("fonts/Inter-Medium.ttf"), semibold: asset("fonts/Inter-SemiBold.ttf") };

export const MAX_PDF_ROWS = 3000;
export const MAX_PDF_COLUMNS = 30;
const MAX_CELL_CHARS = 400;
const TYPES = new Set(["text", "number", "money"]);
const C = { ink: "#1c2a43", muted: "#55647d", blueDeep: "#234a7e", blueSoft: "#e4edf9", stripe: "#f5f8fc", rule: "#aabad2" };

const clean = (value) => String(value ?? "").replace(/[\u0000-\u0008\u000B-\u001F]/g, " ").slice(0, MAX_CELL_CHARS);

/** Checks the request and returns it cleaned, or { error: { code, message } }. */
export const parseTablePdfRequest = (body) => {
  const bad = (code, message) => ({ error: { code, message } });
  if (!body || typeof body !== "object") return bad("INVALID_EXPORT", "The table to export is missing.");
  const { title, exportedAt, filters, columns, rows } = body;
  if (typeof title !== "string" || !title.trim()) return bad("INVALID_EXPORT", "The export needs a title.");
  if (!Array.isArray(columns) || columns.length === 0) return bad("INVALID_EXPORT", "The export needs at least one column.");
  if (columns.length > MAX_PDF_COLUMNS) return bad("TOO_MANY_COLUMNS", `A PDF can have at most ${MAX_PDF_COLUMNS} columns. Use Excel for a wider table.`);
  if (!Array.isArray(rows)) return bad("INVALID_EXPORT", "The export needs its rows.");
  if (rows.length > MAX_PDF_ROWS) return bad("TOO_MANY_ROWS", `A PDF can have at most ${MAX_PDF_ROWS.toLocaleString("en-IN")} rows. Use Excel for anything bigger.`);
  if (rows.some((row) => !Array.isArray(row) || row.length !== columns.length)) return bad("INVALID_EXPORT", "Every row must have one cell for each column.");
  const parsedAt = new Date(exportedAt);
  return {
    title: clean(title).slice(0, 100),
    exportedAt: Number.isNaN(parsedAt.getTime()) ? new Date() : parsedAt,
    filters: (Array.isArray(filters) ? filters : []).slice(0, 30).map((f) => ({ label: clean(f?.label).slice(0, 60), value: clean(f?.value).slice(0, 200) })),
    columns: columns.map((c) => ({ label: clean(c?.label).slice(0, 60), type: TYPES.has(c?.type) ? c.type : "text" })),
    rows
  };
};

const NUMBER = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const MONEY = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** What a cell prints. Numbers in Indian grouping; money with the rupee sign. */
export const cellText = (value, type) => {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number" && Number.isFinite(value)) return type === "money" ? `₹${MONEY.format(value)}` : NUMBER.format(value);
  return clean(value);
};

export const tablePdfFileName = (title, now = new Date()) => {
  const slug = String(title).normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "Export";
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" }).format(now).replace(/ /g, "-");
  return `${slug}_${date}_MKM.pdf`;
};
export { contentDisposition };

export const renderTablePdf = ({ title, deliverTo = "", exportedAt, filters, columns, rows }) => new Promise((resolve, reject) => {
  const landscape = columns.length > 6;
  const doc = new PDFDocument({ size: "A4", layout: landscape ? "landscape" : "portrait", bufferPages: true, margins: { top: 36, left: 36, right: 36, bottom: 44 }, info: { Title: `${title} · Montessori Kitchen Management` } });
  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  doc.on("end", () => resolve(Buffer.concat(chunks)));
  doc.on("error", reject);
  doc.registerFont("Inter", FONTS.regular).registerFont("Inter-Medium", FONTS.medium).registerFont("Inter-SemiBold", FONTS.semibold);

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = doc.page.height - doc.page.margins.bottom;
  const PAD = 4;
  const FONT_SIZE = columns.length > 10 ? 6.5 : 8;
  const texts = rows.map((row) => row.map((v, i) => cellText(v, columns[i].type)));

  // Column widths follow the longest text in each column (header included), kept between a floor and a ceiling.
  const weights = columns.map((c, i) => Math.min(Math.max(c.label.length, ...texts.map((r) => r[i].length), 4), 40));
  const total = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / total) * width);
  const right = columns.map((c) => c.type !== "text");

  doc.font("Inter-SemiBold").fontSize(18).fillColor(C.ink).text(title, left, doc.y, { width });
  doc.moveDown(0.2);
  if (deliverTo) doc.font("Inter-Medium").fontSize(9.5).fillColor(C.ink).text(deliverTo, { width });
  doc.font("Inter").fontSize(8.5).fillColor(C.muted);
  doc.text(`Exported ${formatGeneratedAt(exportedAt.toISOString(), "Asia/Kolkata")}`, { width });
  const filterLine = filters.length ? filters.map((f) => `${f.label}: ${f.value}`).join(" · ") : "None. Every row is included.";
  doc.text(`Filters: ${filterLine}`, { width });
  doc.text(`${rows.length} ${rows.length === 1 ? "row" : "rows"}`, { width });
  doc.moveDown(0.5);
  doc.save().lineWidth(0.8).strokeColor(C.rule).moveTo(left, doc.y).lineTo(left + width, doc.y).stroke().restore();
  doc.y += 10;

  const header = () => {
    doc.font("Inter-SemiBold").fontSize(FONT_SIZE);
    const h = Math.max(...columns.map((c, i) => doc.heightOfString(c.label, { width: widths[i] - 2 * PAD }))) + 2 * PAD;
    const y = doc.y;
    doc.save().fillColor(C.blueSoft).rect(left, y, width, h).fill().restore();
    let x = left;
    columns.forEach((c, i) => {
      doc.fillColor(C.blueDeep).text(c.label, x + PAD, y + PAD, { width: widths[i] - 2 * PAD, align: right[i] ? "right" : "left" });
      x += widths[i];
    });
    doc.y = y + h;
  };
  header();

  texts.forEach((cells, r) => {
    doc.font("Inter").fontSize(FONT_SIZE);
    const h = Math.max(...cells.map((t, i) => doc.heightOfString(t || " ", { width: widths[i] - 2 * PAD }))) + 2 * PAD;
    if (doc.y + h > bottom) { doc.addPage(); header(); }
    const y = doc.y;
    if (r % 2 === 1) doc.save().fillColor(C.stripe).rect(left, y, width, h).fill().restore();
    let x = left;
    cells.forEach((t, i) => {
      doc.fillColor(C.ink).text(t, x + PAD, y + PAD, { width: widths[i] - 2 * PAD, align: right[i] ? "right" : "left" });
      x += widths[i];
    });
    doc.y = y + h;
  });
  if (rows.length === 0) doc.font("Inter").fontSize(9).fillColor(C.muted).text("No rows.", left + PAD, doc.y + 6);

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.font("Inter").fontSize(7.5).fillColor(C.muted);
    doc.text(`Montessori Kitchen Management · ${title}`, left, doc.page.height - 30, { lineBreak: false });
    const page = `Page ${i + 1} of ${range.count}`;
    doc.text(page, left + width - doc.widthOfString(page), doc.page.height - 30, { lineBreak: false });
  }
  doc.end();
});
