import { describe, expect, it } from "vitest";
import { readCountSheet } from "./stockCount.js";

const stock = (kitchen, product, qty) => ({
  godownId: { _id: `k-${kitchen}`, name: kitchen }, stockItemId: { _id: `p-${product}`, name: product, unitId: { symbol: "kg" } }, qtyBaseUnit: qty,
});
const stocks = [stock("Main Kitchen", "Rice", 12), stock("Main Kitchen", "Dal", 8), stock("Central Store", "Rice", 40)];
const intro = [["Stock levels"], ["Exported 20/11/2026, 10:00 IST"], ["Filters: None"], ["3 rows"], []];

describe("readCountSheet: one kitchen (Current Qty)", () => {
  const header = ["Godown", "Item", "Category", "Current Qty", "Unit", "Threshold", "Status", "Use first"];
  it("turns changed counts into changes, counts matching ones, and skips blanks", () => {
    const result = readCountSheet([...intro, header,
      ["Main Kitchen", "Rice", "Grains", 10, "kg"],
      ["main kitchen ", " DAL", "Pulses", "8", "kg"],
      ["Central Store", "Rice", "Grains", "", "kg"],
    ], stocks);
    expect(result.problems).toEqual([]);
    expect(result.unchanged).toBe(1);
    expect(result.changes).toEqual([{ godownId: "k-Main Kitchen", stockItemId: "p-Rice", product: "Rice", kitchen: "Main Kitchen", unit: "kg", before: 12, counted: 10, change: -2 }]);
  });
  it("lists rows it cannot use, by line, and keeps going", () => {
    const result = readCountSheet([...intro, header,
      ["Main Kitchen", "Ghee", "Oils", 3],
      ["Main Kitchen", "Rice", "Grains", "ten"],
      ["Main Kitchen", "Dal", "Pulses", -1],
      ["Main Kitchen", "Dal", "Pulses", "1,200"],
      ["Main Kitchen", "Dal", "Pulses", 5],
    ], stocks);
    expect(result.problems).toEqual([
      "Line 7: Ghee at Main Kitchen: not in today's stock list, so it was skipped.",
      "Line 8: Rice at Main Kitchen: “ten” is not an amount of 0 or more.",
      "Line 9: Dal at Main Kitchen: “-1” is not an amount of 0 or more.",
      "Line 11: Dal at Main Kitchen: appears more than once; only the first is used.",
    ]);
    expect(result.changes.map((c) => [c.product, c.counted, c.change])).toEqual([["Dal", 1200, 1192]]);
  });
});

describe("readCountSheet: all kitchens (a column per kitchen)", () => {
  it("reads each kitchen column and ignores Combined", () => {
    const result = readCountSheet([...intro,
      ["Product", "Category", "Unit", "Central Store", "Main Kitchen", "Combined"],
      ["Rice", "Grains", "kg", 38, 12, 999],
      ["Dal", "Pulses", "kg", "", 9, 9],
    ], stocks);
    expect(result.problems).toEqual([]);
    expect(result.unchanged).toBe(1);
    expect(result.changes.map((c) => [c.product, c.kitchen, c.change])).toEqual([["Dal", "Main Kitchen", 1], ["Rice", "Central Store", -2]]);
  });
});

describe("readCountSheet: other files", () => {
  it("says so when the file is not a Stock levels export", () => {
    expect(readCountSheet([["Name", "Phone"], ["Kurnool Traders", "98"]], stocks)).toEqual({
      changes: [], unchanged: 0, problems: ["This is not a Stock levels export. Export the list as Excel, type your counts in it, and choose that file."],
    });
  });
});
