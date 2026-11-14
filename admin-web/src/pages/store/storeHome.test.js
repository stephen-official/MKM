import { describe, expect, it } from "vitest";
import { homeTiles, splitText, tally } from "./storeHome.js";

const now = new Date("2026-10-20T06:00:00Z");
const k = (name) => ({ name });
const stock = (kitchen, item, qty, threshold = 0) => ({ godownId: { _id: kitchen, name: kitchen }, stockItemId: { _id: item, name: item }, qtyBaseUnit: qty, thresholdBaseUnit: threshold });
const tileOf = (tiles, key) => tiles.find((tile) => tile.key === key);

describe("store home", () => {
  it("tallies per kitchen, biggest first, and only says a split when more than one kitchen has some", () => {
    const parts = tally([{ g: k("Junior") }, { g: k("Main") }, { g: k("Main") }, { g: null }], (row) => row.g?.name);
    expect(parts).toEqual([{ name: "Main", count: 2 }, { name: "Junior", count: 1 }]);
    expect(splitText(parts)).toBe("Main 2 · Junior 1");
    expect(splitText([{ name: "Main", count: 2 }])).toBe("");
  });

  it("counts what needs attention, with a split by kitchen", () => {
    const tiles = homeTiles({
      requests: [{ status: "pending", godownId: k("Main") }, { status: "pending", godownId: k("Junior") }, { status: "approved", godownId: k("Main") }],
      orders: [{ status: "closed" }, { status: "open", closesAt: "2026-10-22T00:00:00Z" }, { status: "ordered", contributions: [{ items: [{ approvedAt: "x" }] }] }],
      tickets: [{ godownId: k("Main") }],
      transfers: [{ status: "pending", toGodownId: k("Junior") }, { status: "accepted", toGodownId: k("Main") }],
      stocks: [stock("Main", "Rice", 0), stock("Main", "Dal", 2, 5), stock("Junior", "Oil", 1, 5), stock("Junior", "Salt", 9, 5)],
      batches: [{ godownId: { _id: "Junior" }, stockItemId: { _id: "Salt" }, expiryDate: "2026-10-22T00:00:00+05:30", remainingQtyBaseUnit: 3 }]
    }, now);
    expect(tileOf(tiles, "usage")).toMatchObject({ count: 2, split: "Junior 1 · Main 1" });
    expect(tileOf(tiles, "orders").count).toBe(1);
    expect(tileOf(tiles, "ontheway").count).toBe(1);
    expect(tileOf(tiles, "problems")).toMatchObject({ count: 1, split: "" });
    expect(tileOf(tiles, "transfers").count).toBe(1);
    expect(tileOf(tiles, "out")).toMatchObject({ count: 1 });
    expect(tileOf(tiles, "low")).toMatchObject({ count: 2, split: "Junior 1 · Main 1" });
    expect(tileOf(tiles, "usefirst").count).toBe(1);
  });

  it("leaves a tile unknown, not zero, when its list could not be loaded", () => {
    const tiles = homeTiles({ requests: [], orders: null, stocks: [stock("Main", "Rice", 0)], batches: null }, now);
    expect(tileOf(tiles, "usage").count).toBe(0);
    expect(tileOf(tiles, "orders").count).toBeNull();
    expect(tileOf(tiles, "out").count).toBe(1);
    expect(tileOf(tiles, "usefirst").count).toBeNull();
  });
});
