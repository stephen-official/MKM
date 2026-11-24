import XLSX from "xlsx-js-style";
import { BUSINESS_TZ, downloadName } from "./businessTime.js";

/*
 * "Describe the table once." A screen gives:
 *   { name, columns: [{ label, value(row), type?: "text" | "number" | "money" }], rows, filters: [{ label, value }] }
 * The same description makes the Excel file here and the PDF on the server, so the two can never disagree.
 * Copied in spirit from HungerHunt's tableExport.js. No frozen header row (xlsx-js-style cannot do it); the filter arrows work.
 */

/** Largest PDF we will make. The popup tells people to use Excel for more. Keep in step with backend exportRoutes MAX_PDF_ROWS. */
export const MAX_PDF_ROWS = 3000;

const MONEY_FORMAT = "₹#,##0.00";
const NUMBER_FORMAT = "#,##0.##";

/** One cell, cleaned: numbers stay numbers for number/money columns; everything else becomes text. Empty stays "". */
export const cellValue = (raw, type = "text") => {
  if (raw === null || raw === undefined || raw === "") return "";
  if (type === "number" || type === "money") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : String(raw);
  }
  return String(raw);
};

/** Only filters that are actually set, as { label, value } with text values. */
export const activeFilters = (filters = []) =>
  filters
    .filter((f) => f && f.value !== null && f.value !== undefined && String(f.value).trim() !== "")
    .map((f) => ({ label: String(f.label), value: String(f.value) }));

export const filtersText = (filters) => {
  const list = activeFilters(filters);
  return list.length ? list.map((f) => `${f.label}: ${f.value}`).join(" · ") : "None. Every row is included.";
};

/** "16/11/2026, 14:05 IST" */
export const stampText = (now = new Date()) =>
  `${new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(now)} IST`;

/** "Deliver to: …" for the top of every export (Settings › Office contact), on one line; "" when no address is saved.
    Keep in step with backend src/exports/deliverTo.js. */
export const deliverToText = (address) => {
  const line = String(address ?? "").split("\n").map((part) => part.trim().replace(/,+$/, "").trim()).filter(Boolean).join(", ");
  return line ? `Deliver to: ${line}` : "";
};

/** The rows as plain arrays of cells, in column order. */
export const tableMatrix = (columns, rows) =>
  rows.map((row) => columns.map((c) => cellValue(c.value(row), c.type)));

export const exportFileName = (name, ext, now = new Date()) =>
  downloadName(String(name).trim().replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") || "Export", ext, now);

const HEADER_STYLE = {
  font: { bold: true, color: { rgb: "234A7E" } },
  fill: { patternType: "solid", fgColor: { rgb: "E4EDF9" } },
  alignment: { vertical: "center", wrapText: true }
};

/** The workbook as bytes (an array buffer). Title, delivery address (when saved), exported time, filters, row count, a blank
    line, then header + rows. */
export const buildExcelBytes = ({ name, columns, rows, filters = [], deliveryAddress = "", now = new Date() }) => {
  const matrix = tableMatrix(columns, rows);
  const deliverTo = deliverToText(deliveryAddress);
  const intro = [
    [name],
    ...(deliverTo ? [[deliverTo]] : []),
    [`Exported ${stampText(now)}`],
    [`Filters: ${filtersText(filters)}`],
    [`${rows.length} ${rows.length === 1 ? "row" : "rows"}`],
    []
  ];
  const headerRow = intro.length;
  const aoa = [...intro, columns.map((c) => c.label), ...matrix];
  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Title in bold, larger.
  ws.A1.s = { font: { bold: true, sz: 14, color: { rgb: "1C2A43" } } };
  columns.forEach((_, c) => {
    const head = ws[XLSX.utils.encode_cell({ r: headerRow, c })];
    if (head) head.s = HEADER_STYLE;
  });
  matrix.forEach((cells, r) => {
    cells.forEach((v, c) => {
      const cell = ws[XLSX.utils.encode_cell({ r: headerRow + 1 + r, c })];
      if (!cell || typeof v !== "number") return;
      cell.z = columns[c].type === "money" ? MONEY_FORMAT : NUMBER_FORMAT;
    });
  });

  // Widths from the longest text in each column (header included), kept sensible.
  ws["!cols"] = columns.map((col, c) => {
    const longest = Math.max(String(col.label).length, ...matrix.map((cells) => String(cells[c]).length), 0);
    return { wch: Math.min(Math.max(longest + 2, 8), 50) };
  });
  if (columns.length) {
    ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: headerRow, c: 0 }, e: { r: headerRow + rows.length, c: columns.length - 1 } }) };
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, String(name).replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Export");
  return XLSX.write(wb, { bookType: "xlsx", type: "array" });
};

/** What the server's PDF route takes. Keep in step with backend exportRoutes. */
export const buildPdfRequest = ({ name, columns, rows, filters = [], now = new Date() }) => ({
  title: name,
  exportedAt: now.toISOString(),
  filters: activeFilters(filters),
  columns: columns.map((c) => ({ label: c.label, type: c.type || "text" })),
  rows: tableMatrix(columns, rows)
});
