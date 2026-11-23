import { describe, expect, it } from "vitest";
import { EMPTY_DATES, batchesFor, datesActive, filterByDates, lastMoves, searchSuggestions, levelCounts, matchesFilter, mostUsedShelf, pivotKitchens, pivotLevels, productSummary, rowStatus, stockValue, visibleLevels } from "./levels.js";
import { soonestExpiry } from "../store/storeStock.js";

const row = (name, qty, extra = {}, kitchen = "K1", threshold = 0) => ({
  _id: `${kitchen}-${name}`, qtyBaseUnit: qty, thresholdBaseUnit: threshold, godownId: { _id: kitchen, name: kitchen },
  stockItemId: { _id: name, name, archived: false, stockGroupId: { name: "Veg" }, ...extra }
});
const batch = (name, remaining, expiry, price = 10, kitchen = "K1") => ({
  godownId: { _id: kitchen }, stockItemId: { _id: name }, remainingQtyBaseUnit: remaining, unitPrice: price, expiryDate: expiry, receivedAt: "2026-11-01T00:00:00Z"
});

describe("rowStatus", () => {
  it("shows the worst status first", () => {
    expect(rowStatus(row("a", 5, { archived: true }), -3)).toBe("archived");
    expect(rowStatus(row("a", 5), -1)).toBe("expired");
    expect(rowStatus(row("a", 0), undefined)).toBe("out");
    expect(rowStatus(row("a", 2, {}, "K1", 3), undefined)).toBe("low");
    expect(rowStatus(row("a", 5), 4)).toBe("expiring");
    expect(rowStatus(row("a", 5), 20)).toBe("ok");
    expect(rowStatus(row("a", 5), undefined)).toBe("ok");
  });
});

describe("filters and counts", () => {
  const rows = [row("Rice", 5), row("Dal", 0), row("Oil", 2, {}, "K1", 3), row("Salt", 9), row("Old", 4, { archived: true })];
  const expiry = soonestExpiry([batch("Rice", 5, "2026-11-18T00:00:00Z"), batch("Salt", 9, "2026-11-10T00:00:00Z")], "2026-11-16");
  it("keeps archived products out of everything but the Archived chip", () => {
    expect(matchesFilter(rows[4], "all", undefined)).toBe(false);
    expect(matchesFilter(rows[4], "archived", undefined)).toBe(true);
    expect(visibleLevels(rows, { filter: "all", expiry }).map((r) => r.stockItemId.name)).toEqual(["Dal", "Oil", "Rice", "Salt"]);
  });
  it("counts every chip", () => {
    expect(levelCounts(rows, expiry)).toEqual({ all: 4, low: 1, out: 1, expiring: 1, expired: 1, archived: 1 });
  });
  it("searches product and group, ignoring case", () => {
    expect(visibleLevels(rows, { query: "rIC", expiry }).length).toBe(1);
    expect(visibleLevels(rows, { query: "veg", expiry }).length).toBe(4);
  });
});

describe("stockValue and batchesFor", () => {
  const batches = [batch("Rice", 5, null, 10), batch("Rice", 2, "2026-11-20T00:00:00Z", 20), batch("Dal", 3, null, null), batch("Dal", 0, null, 5)];
  it("adds up priced stock and counts unpriced batches", () => {
    const value = stockValue(batches);
    expect(value.total).toBe(90);
    expect(value.unpriced).toBe(1);
    expect(value.byRow.get("K1:Rice")).toBe(90);
  });
  it("lists a row's batches with stock, soonest expiry first", () => {
    const list = batchesFor(batches, row("Rice", 7));
    expect(list.map((b) => b.remainingQtyBaseUnit)).toEqual([2, 5]);
  });
});

describe("pivotLevels", () => {
  const rows = [row("Rice", 5, {}, "K2"), row("Rice", 0, {}, "K1"), row("Dal", 9, {}, "K1"), row("Old", 3, { archived: true }, "K1")];
  it("makes one row per product with a cell per kitchen and the combined total", () => {
    const list = pivotLevels(rows);
    expect(list.map((p) => p.name)).toEqual(["Dal", "Rice"]);
    const rice = list[1];
    expect([...rice.cells.keys()].sort()).toEqual(["K1", "K2"]);
    expect(rice.total).toBe(5);
  });
  it("lists a product when any kitchen matches, and still shows every kitchen's cell", () => {
    const out = pivotLevels(rows, { filter: "out" });
    expect(out.map((p) => p.name)).toEqual(["Rice"]);
    expect(out[0].cells.size).toBe(2);
    expect(pivotLevels(rows, { filter: "archived" }).map((p) => p.name)).toEqual(["Old"]);
  });
  it("lists kitchens A to Z, an old central store mark included", () => {
    const names = pivotKitchens([{ name: "B" }, { name: "Store", isCentralStore: true }, { name: "A" }]).map((g) => g.name);
    expect(names).toEqual(["A", "B", "Store"]);
  });
});

describe("mostUsedShelf", () => {
  const dated = (name, remaining, received, expiry) => ({ ...batch(name, remaining, expiry), receivedAt: received });
  it("keeps the batch with the most shelf life used, ignoring empty and undated batches", () => {
    const list = [
      dated("Milk", 5, "2026-11-01T00:00:00+05:30", "2026-11-21T00:00:00+05:30"),
      dated("Milk", 2, "2026-11-10T00:00:00+05:30", "2026-11-20T00:00:00+05:30"),
      dated("Milk", 0, "2026-10-01T00:00:00+05:30", "2026-10-10T00:00:00+05:30"),
      batch("Milk", 4, null),
      dated("Rice", 9, "2026-11-01T00:00:00+05:30", "2027-11-01T00:00:00+05:30")
    ];
    const best = mostUsedShelf(list, "2026-11-16");
    expect(best.get("K1:Milk").percent).toBe(75);
    expect(best.get("K1:Milk").batch.remainingQtyBaseUnit).toBe(5);
    expect(best.get("K1:Rice").percent).toBe(4);
  });
});


describe("productSummary", () => {
  const entryOf = (rows) => pivotLevels(rows)[0];
  it("shows the worst kitchen's status and how many kitchens share it", () => {
    const rows = [row("Rice", 5, {}, "K1"), row("Rice", 0, {}, "K2"), row("Rice", 0, {}, "K3"), row("Rice", 1, {}, "K4", 3)];
    expect(productSummary(entryOf(rows))).toEqual({ status: "out", kitchens: 2, days: undefined });
  });
  it("puts expired above out, and keeps the soonest use-first days", () => {
    const rows = [row("Rice", 0, {}, "K1"), row("Rice", 5, {}, "K2")];
    const expiry = soonestExpiry([batch("Rice", 5, "2026-11-10T00:00:00Z", 10, "K2")], "2026-11-16");
    expect(productSummary(entryOf(rows), expiry)).toEqual({ status: "expired", kitchens: 1, days: -6 });
  });
  it("says archived for an archived product, and ok when every kitchen is fine", () => {
    expect(productSummary(pivotLevels([row("Old", 5, { archived: true })], { filter: "archived" })[0]).status).toBe("archived");
    expect(productSummary(entryOf([row("Salt", 5, {}, "K1"), row("Salt", 9, {}, "K2")]))).toEqual({ status: "ok", kitchens: 2, days: undefined });
  });
});

describe("lastMoves", () => {
  it("finds the latest delivery in and the latest use", () => {
    const ledger = [
      { date: "2026-10-01", type: "RECEIVED", qtyIn: 10, qtyOut: 0 },
      { date: "2026-10-05", type: "CONSUMPTION", qtyIn: 0, qtyOut: 2 },
      { date: "2026-10-09", type: "TRANSFER_IN", qtyIn: 3, qtyOut: 0 },
      { date: "2026-10-12", type: "ADJUSTMENT", qtyIn: 1, qtyOut: 0 },
    ];
    expect(lastMoves(ledger)).toEqual({ received: { date: "2026-10-09", qty: 3, transfer: true }, used: { date: "2026-10-05", qty: 2 } });
  });
  it("gives null when nothing came in or was used", () => {
    expect(lastMoves([])).toEqual({ received: null, used: null });
  });
});

describe("search", () => {
  const rows = [row("Rice", 5, {}, "Main Kitchen"), row("Dal", 0, {}, "Main Kitchen"), row("Rice", 9, {}, "Central Store"), row("Oil", 2, { stockGroupId: { name: "Oils" } }, "Central Store", 3), row("Old", 1, { archived: true })];
  it("finds rows by kitchen name as well as product and category", () => {
    expect(visibleLevels(rows, { query: "central" }).map((r) => r.stockItemId.name)).toEqual(["Oil", "Rice"]);
    expect(visibleLevels(rows, { query: "oils" }).map((r) => r.stockItemId.name)).toEqual(["Oil"]);
  });
  it("suggests kitchens, the biggest categories and products needing attention when the box is empty", () => {
    expect(searchSuggestions(rows)).toEqual([
      { key: "kitchens", label: "Kitchens", values: ["Central Store", "Main Kitchen"] },
      { key: "categories", label: "Categories", values: ["Veg", "Oils"] },
      { key: "attention", label: "Needs attention", values: ["Dal", "Oil"] },
    ]);
  });
  it("leaves kitchens out for one kitchen, and narrows every group while typing", () => {
    expect(searchSuggestions(rows, { kitchens: false }).map((g) => g.key)).toEqual(["categories", "attention"]);
    expect(searchSuggestions(rows, { query: "o" })).toEqual([
      { key: "kitchens", label: "Kitchens", values: ["Central Store"] },
      { key: "categories", label: "Categories", values: ["Oils"] },
      { key: "products", label: "Products", values: ["Oil"] },
    ]);
  });
});

describe("filterByDates", () => {
  const rows = [row("Rice", 5), row("Dal", 4), row("Salt", 3)];
  const batches = [
    { ...batch("Rice", 5, "2026-12-01T00:00:00Z"), receivedAt: "2026-11-02T00:00:00Z" },
    { ...batch("Dal", 4, "2027-03-01T00:00:00Z"), receivedAt: "2026-10-10T00:00:00Z" },
    { ...batch("Dal", 0, "2026-11-20T00:00:00Z"), receivedAt: "2026-11-05T00:00:00Z" }, // used up: ignored
  ];
  const names = (list) => list.map((r) => r.stockItemId.name);
  it("keeps every row when no date is set", () => {
    expect(names(filterByDates(rows, batches, EMPTY_DATES))).toEqual(["Rice", "Dal", "Salt"]);
  });
  it("keeps rows with a batch received in the range, ends included, and ignores used-up batches", () => {
    expect(names(filterByDates(rows, batches, { ...EMPTY_DATES, receivedFrom: "2026-11-01", receivedTo: "2026-11-02" }))).toEqual(["Rice"]);
    expect(names(filterByDates(rows, batches, { ...EMPTY_DATES, receivedTo: "2026-10-31" }))).toEqual(["Dal"]);
  });
  it("keeps rows with a batch expiring in the range, and needs both ranges when both are set", () => {
    expect(names(filterByDates(rows, batches, { ...EMPTY_DATES, expiryFrom: "2026-11-15", expiryTo: "2026-12-31" }))).toEqual(["Rice"]);
    expect(names(filterByDates(rows, batches, { receivedFrom: "2026-10-01", receivedTo: "2026-10-31", expiryFrom: "2026-11-15", expiryTo: "2026-12-31" }))).toEqual([]);
  });
  it("counts how many ranges are set", () => {
    expect(datesActive(EMPTY_DATES)).toBe(0);
    expect(datesActive({ ...EMPTY_DATES, receivedTo: "2026-11-01", expiryFrom: "2026-11-02" })).toBe(2);
  });
});
