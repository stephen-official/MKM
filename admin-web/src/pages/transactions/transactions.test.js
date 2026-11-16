import { describe, expect, it } from "vitest";
import {
  activeFilterCount, emptyFilters, exportRows, filterOptions, filterRows, nextSort, periodRange, rangeLabel, rangeProblem, sortRows, totalsOf,
} from "./transactions.js";

const row = (over) => ({
  id: "1", kind: "usage", source: "direct", at: "2026-11-10T05:00:00.000Z", reference: "USE-AAAAAA",
  kitchens: [{ id: "k1", name: "Main Kitchen" }], status: "recorded", statusLabel: "Recorded", by: "Asha",
  supplier: null, items: [{ productId: "p1", name: "Rice", qty: 4, unit: "kg", pack: "", value: 48 }], itemCount: 1,
  value: 48, valueComplete: true, note: "", ...over,
});

const rows = [
  row({}),
  row({ id: "2", kind: "transfer", source: null, at: "2026-11-11T05:00:00.000Z", reference: "TR-BBBBBB", status: "pending", statusLabel: "Waiting to be accepted", value: null,
    kitchens: [{ id: "k1", name: "Main Kitchen" }, { id: "k2", name: "Junior Kitchen" }], from: { name: "Main Kitchen" }, to: { name: "Junior Kitchen" }, by: "Ravi" }),
  row({ id: "3", kind: "purchase", source: "shared_order", at: "2026-11-12T05:00:00.000Z", reference: "ORD-0001", status: "ordered", statusLabel: "Ordered", value: 500,
    kitchens: [{ id: "k2", name: "Junior Kitchen" }], supplier: "Kurnool Traders", by: "Admin", items: [{ productId: "p2", name: "Dal", qty: 5, unit: "kg", kitchen: "Junior Kitchen", value: null }] }),
];

describe("periods", () => {
  const now = new Date("2026-11-14T20:00:00.000Z"); // 01:30 IST on Sun 15 Nov
  it("resolves quick periods on the Kolkata calendar", () => {
    expect(periodRange("today", now)).toEqual({ from: "2026-11-15", to: "2026-11-15" });
    expect(periodRange("yesterday", now)).toEqual({ from: "2026-11-14", to: "2026-11-14" });
    expect(periodRange("week", now)).toEqual({ from: "2026-11-09", to: "2026-11-15" });
    expect(periodRange("month", now)).toEqual({ from: "2026-11-01", to: "2026-11-15" });
    expect(periodRange("year", now)).toEqual({ from: "2025-11-15", to: "2026-11-15" });
    expect(rangeProblem(periodRange("year", now))).toBeNull();
  });
  it("labels and checks ranges", () => {
    expect(rangeLabel({ from: "2026-11-14", to: "2026-11-14" })).toBe("14 Nov 2026");
    expect(rangeLabel({ from: "2026-11-01", to: "2026-11-14" })).toBe("1 Nov – 14 Nov 2026");
    expect(rangeLabel({ from: "2025-12-20", to: "2026-01-05" })).toBe("20 Dec 2025 – 5 Jan 2026");
    expect(rangeProblem({ from: "2026-11-14", to: "2026-11-01" })).toMatch(/before/);
    expect(rangeProblem({ from: "2024-01-01", to: "2026-11-01" })).toMatch(/year/);
    expect(rangeProblem({ from: "", to: "2026-11-01" })).toMatch(/both/);
  });
});

describe("filters", () => {
  it("narrows by tab, kitchen, status, person, value and search", () => {
    expect(filterRows(rows, { tab: "transfer" }).map((r) => r.id)).toEqual(["2"]);
    expect(filterRows(rows, { filters: { ...emptyFilters(), kitchens: ["Junior Kitchen"] } }).map((r) => r.id)).toEqual(["2", "3"]);
    expect(filterRows(rows, { filters: { ...emptyFilters(), statuses: ["ordered"] } }).map((r) => r.id)).toEqual(["3"]);
    expect(filterRows(rows, { filters: { ...emptyFilters(), people: ["Asha"] } }).map((r) => r.id)).toEqual(["1"]);
    expect(filterRows(rows, { filters: { ...emptyFilters(), min: "100" } }).map((r) => r.id)).toEqual(["3"]);
    expect(filterRows(rows, { filters: { ...emptyFilters(), max: "100" } }).map((r) => r.id)).toEqual(["1"], "a record with no value never passes a maximum");
    expect(filterRows(rows, { query: "kurnool" }).map((r) => r.id)).toEqual(["3"]);
    expect(filterRows(rows, { query: "dal" }).map((r) => r.id)).toEqual(["3"]);
  });
  it("offers only what the tab holds, with counts", () => {
    const options = filterOptions(rows, "all");
    expect(options.kitchens).toEqual([{ value: "Junior Kitchen", count: 2 }, { value: "Main Kitchen", count: 2 }]);
    expect(filterOptions(rows, "usage").statuses).toEqual([{ value: "recorded", count: 1, label: "Recorded" }]);
    expect(filterOptions(rows, "purchase").sources).toEqual([{ value: "shared_order", count: 1, label: "Shared order" }]);
  });
  it("counts active filters, a value range as one", () => {
    expect(activeFilterCount(emptyFilters())).toBe(0);
    expect(activeFilterCount({ ...emptyFilters(), kitchens: ["a"], min: "1", max: "9" })).toBe(2);
  });
});

describe("sorting, totals and export", () => {
  it("sorts newest first by default and flips on a second click", () => {
    expect(sortRows(rows).map((r) => r.id)).toEqual(["3", "2", "1"]);
    expect(sortRows(rows, { key: "value", direction: "desc" }).map((r) => r.id)).toEqual(["3", "1", "2"]);
    expect(nextSort({ key: "at", direction: "desc" }, "value")).toEqual({ key: "value", direction: "asc" });
    expect(nextSort({ key: "value", direction: "asc" }, "value")).toEqual({ key: "value", direction: "desc" });
  });
  it("totals what is on screen", () => {
    expect(totalsOf(rows)).toEqual({ records: 3, value: 548, unvalued: 1, products: 2, kitchens: 2 });
  });
  it("exports one line per item with the record repeated", () => {
    const lines = exportRows(rows, { dateOf: () => "d", timeOf: () => "t" });
    expect(lines).toHaveLength(3);
    expect(lines[1].slice(0, 6)).toEqual(["d", "t", "Transfer", "TR-BBBBBB", "Main Kitchen → Junior Kitchen", "Waiting to be accepted"]);
    expect(lines[2][9]).toBe("Junior Kitchen");
  });
});
