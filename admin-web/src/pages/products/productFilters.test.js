import { describe, expect, it } from "vitest";
import { TAB_BOXES, boxCounts, kindsOf, matchesBoxes, paramFromTicks, tabFor, ticksFromParam } from "./productFilters.js";

const p = (extra = {}) => ({ archived: false, missing: [], imageUrl: "x.jpg", fssaiMissing: false, ...extra });
const ghee = p({ missing: ["price"], imageUrl: "" });
const dal = p({ imageUrl: "" });
const soap = p({ missing: ["unit"] });
const rice = p();
const old = p({ archived: true, imageUrl: "", missing: ["price"] });

describe("product filters", () => {
  it("sorts each product under its problems, or nothing missing, or archived alone", () => {
    expect(kindsOf(ghee)).toEqual(["price", "photo"]);
    expect(kindsOf(p({ missing: ["packPrice"], fssaiMissing: true }))).toEqual(["price", "fssai"]);
    expect(kindsOf(soap)).toEqual(["other"]);
    expect(kindsOf(p({ missing: ["vegMark", "storage"], fssaiMissing: true }))).toEqual(["fssai"]);
    expect(kindsOf(rice)).toEqual(["nothing"]);
    expect(kindsOf(old)).toEqual(["archived"]);
  });
  it("shows a product while any of its problems is ticked", () => {
    const noPhotoUnticked = ["price", "fssai", "other"];
    expect(matchesBoxes(ghee, noPhotoUnticked)).toBe(true);
    expect(matchesBoxes(dal, noPhotoUnticked)).toBe(false);
    expect(matchesBoxes(rice, TAB_BOXES.unfinished)).toBe(false);
    expect([ghee, dal, soap, rice, old].every((x) => matchesBoxes(x, TAB_BOXES.all))).toBe(true);
  });
  it("counts each problem, and names the tab a set of ticks matches", () => {
    expect(boxCounts([ghee, dal, soap, rice, old])).toEqual({ price: 1, photo: 2, fssai: 0, other: 1, nothing: 1, archived: 1 });
    expect(tabFor(["other", "fssai", "photo", "price"])).toBe("unfinished");
    expect(tabFor(["nothing"])).toBe("complete");
    expect(tabFor(["price"])).toBe("");
  });
  it("keeps the ticks in the address: clean for All, none, or a list in a fixed order", () => {
    expect(paramFromTicks(TAB_BOXES.all)).toBe(null);
    expect(paramFromTicks([])).toBe("none");
    expect(paramFromTicks(["photo", "price"])).toBe("price,photo");
    expect(ticksFromParam(null)).toEqual(TAB_BOXES.all);
    expect(ticksFromParam("none")).toEqual([]);
    expect(ticksFromParam("photo,price,junk")).toEqual(["price", "photo"]);
    expect(ticksFromParam("junk")).toEqual(TAB_BOXES.all);
    expect(ticksFromParam(paramFromTicks(TAB_BOXES.unfinished))).toEqual(TAB_BOXES.unfinished);
  });
});
