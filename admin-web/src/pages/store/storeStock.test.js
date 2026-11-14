import { describe, expect, it } from "vitest";
import { chipCounts, expiryKey, soonestExpiry, stockHealth, visibleRows } from "./storeStock.js";

const today = "2026-10-20";
const row = (kitchen, item, qty, threshold = 0, group = "Grains") =>
  ({ godownId: { _id: kitchen, name: kitchen }, stockItemId: { _id: item, name: item, stockGroupId: { name: group } }, qtyBaseUnit: qty, thresholdBaseUnit: threshold });
const batch = (kitchen, item, expiryDate, remaining = 5) => ({ godownId: { _id: kitchen }, stockItemId: { _id: item }, expiryDate, remainingQtyBaseUnit: remaining });

describe("store stock", () => {
  it("calls zero out, at or under a set level low, and a level of 0 never low", () => {
    expect([stockHealth(row("k", "Rice", 0, 5)), stockHealth(row("k", "Rice", 5, 5)), stockHealth(row("k", "Rice", 6, 5)), stockHealth(row("k", "Rice", 1, 0))]).toEqual(["out", "low", "ok", "ok"]);
  });

  it("keeps the soonest dated batch with stock per kitchen and product, ignoring empty and undated ones", () => {
    const soonest = soonestExpiry([
      batch("k1", "Rice", "2026-10-25T00:00:00+05:30"), batch("k1", "Rice", "2026-10-22T00:00:00+05:30"),
      batch("k1", "Rice", "2026-10-19T00:00:00+05:30", 0), batch("k1", "Dal", null), batch("k2", "Rice", "2026-11-30T00:00:00+05:30")
    ], today);
    expect(soonest.get("k1:Rice")).toBe(2);
    expect(soonest.has("k1:Dal")).toBe(false);
    expect(soonest.get("k2:Rice")).toBe(41);
  });

  it("searches name and group, filters by chip, and lists A–Z", () => {
    const rows = [row("k1", "Rice", 0), row("k1", "Atta", 2, 5), row("k2", "Dal", 50, 5, "Pulses")];
    const expiry = soonestExpiry([batch("k2", "Dal", "2026-10-23T00:00:00+05:30")], today);
    const names = (opts) => visibleRows(rows, { expiry, ...opts }).map((r) => r.stockItemId.name);
    expect(names({})).toEqual(["Atta", "Dal", "Rice"]);
    expect(names({ query: "pulse" })).toEqual(["Dal"]);
    expect(names({ filter: "low" })).toEqual(["Atta"]);
    expect(names({ filter: "out" })).toEqual(["Rice"]);
    expect(names({ filter: "expiring" })).toEqual(["Dal"]);
    expect(chipCounts(rows, expiry)).toEqual({ all: 3, low: 1, out: 1, expiring: 1 });
    expect(expiryKey(rows[2])).toBe("k2:Dal");
  });
});
