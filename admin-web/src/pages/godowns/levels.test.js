import { describe, expect, it } from "vitest";
import { alertItems, batchesFor, levelCounts, matchesFilter, mostUsedShelf, pivotKitchens, pivotLevels, rowStatus, stockValue, visibleLevels } from "./levels.js";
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
  it("puts the central store first, then kitchens A to Z", () => {
    const names = pivotKitchens([{ name: "B" }, { name: "Store", isCentralStore: true }, { name: "A" }]).map((g) => g.name);
    expect(names).toEqual(["Store", "A", "B"]);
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

describe("alertItems", () => {
  it("lists only what needs attention, worst first, each linking to its filter", () => {
    const items = alertItems({ all: 24, low: 4, out: 1, expiring: 0, expired: 2, archived: 3 });
    expect(items.map((i) => [i.key, i.count])).toEqual([["out", 1], ["expired", 2], ["low", 4]]);
    expect(items[0].to).toBe("/stock/levels?filter=out");
  });
  it("is empty when nothing needs attention", () => {
    expect(alertItems({ all: 5, low: 0, out: 0, expiring: 0, expired: 0 })).toEqual([]);
    expect(alertItems(undefined)).toEqual([]);
  });
});
