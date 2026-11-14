import { describe, expect, it } from "vitest";
import { filterEntries, isWaiting, transferEntries, usageEntries } from "./storeHistory.js";

const item = (name, qty, symbol = "kg") => ({ stockItemId: { name, unitId: { symbol } }, qtyBaseUnit: qty });

describe("store history", () => {
  it("lists usage newest first with the kitchen, who recorded it and each item with its unit", () => {
    const entries = usageEntries([
      { _id: "a", createdAt: "2026-10-01T05:00:00Z", godownId: { name: "North" }, userId: { name: "Asha" }, items: [item("Rice", 2.5)] },
      { _id: "b", createdAt: "2026-10-02T05:00:00Z", godownId: { name: "South" }, userId: { name: "Ravi" }, items: [item("Oil", 1, "L")] }
    ]);
    expect(entries.map((entry) => entry.id)).toEqual(["b", "a"]);
    expect(entries[1]).toMatchObject({ kitchen: "North", by: "Asha", items: [{ name: "Rice", qty: "2.5 kg" }] });
  });

  it("lists transfers from → to with their status", () => {
    const [entry] = transferEntries([{ _id: "t", createdAt: "2026-10-01T05:00:00Z", status: "accepted", fromGodownId: { name: "North" }, toGodownId: { name: "South" }, items: [item("Dal", 4)] }]);
    expect(entry).toMatchObject({ from: "North", to: "South", status: "accepted", items: [{ name: "Dal", qty: "4 kg" }] });
    const [withIds] = transferEntries([{ _id: "t2", status: "pending", fromGodownId: { _id: "k1", name: "North" }, toGodownId: "k2", items: [] }]);
    expect(withIds).toMatchObject({ fromId: "k1", toId: "k2" });
    expect([isWaiting(withIds), isWaiting(entry)]).toEqual([true, false]);
  });

  it("filters by Indian business day and by search, trimming cards to the matching items", () => {
    const entries = usageEntries([
      { _id: "a", createdAt: "2026-10-01T20:00:00Z", godownId: { name: "North" }, items: [item("Rice", 1), item("Dal", 2)] }, // 2 Oct 01:30 IST
      { _id: "b", createdAt: "2026-10-05T05:00:00Z", godownId: { name: "South" }, items: [item("Oil", 1, "L")] }
    ]);
    expect(filterEntries(entries, { date: "2026-10-02" }).map((entry) => entry.id)).toEqual(["a"]);
    expect(filterEntries(entries, { query: "dal" })).toHaveLength(1);
    expect(filterEntries(entries, { query: "dal" })[0].items).toEqual([{ name: "Dal", qty: "2 kg" }]);
    expect(filterEntries(entries, { query: "south" })[0].items).toHaveLength(1); // a kitchen-name match keeps every item
    expect(filterEntries(entries, { query: "nothing" })).toEqual([]);
  });
});
