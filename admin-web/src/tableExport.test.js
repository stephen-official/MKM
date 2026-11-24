import { describe, expect, it } from "vitest";
import XLSX from "xlsx-js-style";
import { activeFilters, buildExcelBytes, deliverToText, buildPdfRequest, cellValue, exportFileName, filtersText, stampText, tableMatrix } from "./tableExport.js";

const columns = [
  { label: "Item", value: (r) => r.name },
  { label: "Qty", value: (r) => r.qty, type: "number" },
  { label: "Cost", value: (r) => r.cost, type: "money" }
];
const rows = [{ name: "Rice", qty: 5, cost: "12.5" }, { name: "Dal", qty: null, cost: 0 }];
const now = new Date("2026-11-16T08:35:00Z");

describe("tableExport", () => {
  it("cleans cells by type", () => {
    expect(cellValue("12.5", "money")).toBe(12.5);
    expect(cellValue(0, "number")).toBe(0);
    expect(cellValue(null, "number")).toBe("");
    expect(cellValue("abc", "number")).toBe("abc");
    expect(cellValue(7)).toBe("7");
  });
  it("keeps only filters that are set", () => {
    const f = [{ label: "Kitchen", value: "Junior" }, { label: "Search", value: "  " }, { label: "Status", value: null }];
    expect(activeFilters(f)).toEqual([{ label: "Kitchen", value: "Junior" }]);
    expect(filtersText(f)).toBe("Kitchen: Junior");
    expect(filtersText([])).toBe("None. Every row is included.");
  });
  it("stamps in India time", () => {
    expect(stampText(now)).toBe("16/11/2026, 14:05 IST");
  });
  it("names files like the rest of the app", () => {
    expect(exportFileName("Store orders / ongoing", "xlsx", now)).toBe("Store-orders-ongoing_16-Nov-2026_MKM.xlsx");
    expect(exportFileName("", "pdf", now)).toBe("Export_16-Nov-2026_MKM.pdf");
  });
  it("builds the matrix and the PDF request from one description", () => {
    expect(tableMatrix(columns, rows)).toEqual([["Rice", 5, 12.5], ["Dal", "", 0]]);
    const req = buildPdfRequest({ name: "Stock", columns, rows, filters: [{ label: "Kitchen", value: "A" }], now });
    expect(req.title).toBe("Stock");
    expect(req.columns).toEqual([{ label: "Item", type: "text" }, { label: "Qty", type: "number" }, { label: "Cost", type: "money" }]);
    expect(req.rows).toHaveLength(2);
    expect(req.filters).toEqual([{ label: "Kitchen", value: "A" }]);
  });
  it("writes an Excel file with the notes, header, rows, rupee format and filter arrows", () => {
    const bytes = buildExcelBytes({ name: "Stock", columns, rows, filters: [{ label: "Kitchen", value: "A" }], now });
    const wb = XLSX.read(bytes, { type: "array", cellNF: true });
    const ws = wb.Sheets.Stock;
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
    expect(aoa[0][0]).toBe("Stock");
    expect(aoa[1][0]).toBe("Exported 16/11/2026, 14:05 IST");
    expect(aoa[2][0]).toBe("Filters: Kitchen: A");
    expect(aoa[3][0]).toBe("2 rows");
    expect(aoa[5]).toEqual(["Item", "Qty", "Cost"]);
    expect(aoa[6]).toEqual(["Rice", 5, 12.5]);
    expect(ws.C7.z).toBe("₹#,##0.00");
    expect(ws["!autofilter"].ref).toBe("A6:C8");
  });
  it("prints the delivery address under the title when one is saved, on one line", () => {
    expect(deliverToText("Montessori Campus,\n  Kurnool ")).toBe("Deliver to: Montessori Campus, Kurnool");
    expect(deliverToText("Gate 2\nKurnool")).toBe("Deliver to: Gate 2, Kurnool");
    expect(deliverToText("  ")).toBe("");
    const bytes = buildExcelBytes({ name: "Stock", columns, rows, deliveryAddress: "Gate 2\nKurnool", now });
    const ws = XLSX.read(bytes, { type: "array" }).Sheets.Stock;
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
    expect(aoa[1][0]).toBe("Deliver to: Gate 2, Kurnool");
    expect(aoa[2][0]).toBe("Exported 16/11/2026, 14:05 IST");
    expect(aoa[6]).toEqual(["Item", "Qty", "Cost"]);
    expect(ws["!autofilter"].ref).toBe("A7:C9");
  });
});
