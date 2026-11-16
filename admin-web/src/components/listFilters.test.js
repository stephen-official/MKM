import { describe, expect, it } from "vitest";
import { activeCount, applyMulti, buildChips, facetOptions, readFilters, toggleValue, writeFilters } from "./listFilters.js";

describe("list filters in the address", () => {
  it("reads search, ticked values and plain values", () => {
    const params = new URLSearchParams("q=rice&kitchen=a,b&role=user&from=2026-11-01&tab=staff");
    expect(readFilters(params, { multi: ["kitchen", "role", "status"], scalar: ["from", "to"] })).toEqual({
      query: "rice", multi: { kitchen: ["a", "b"], role: ["user"], status: [] }, scalar: { from: "2026-11-01", to: "" },
    });
  });
  it("writes changes, drops empty values and leaves other parameters alone", () => {
    const next = writeFilters(new URLSearchParams("tab=staff&kitchen=a"), { query: "  ", multi: { kitchen: [], role: ["user", "admin"] }, scalar: { from: "2026-11-01", to: "" } });
    expect(next.toString()).toBe("tab=staff&role=user%2Cadmin&from=2026-11-01");
    expect(writeFilters(new URLSearchParams(""), { query: "rice" }).get("q")).toBe("rice");
  });
  it("keeps a comma or a percent sign inside a value", () => {
    const next = writeFilters(new URLSearchParams(""), { multi: { by: ["Smith, John", "100% Fresh"] } });
    expect(readFilters(next, { multi: ["by"] }).multi.by).toEqual(["Smith, John", "100% Fresh"]);
  });
  it("toggles a value in and out", () => {
    expect(toggleValue(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleValue(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("facets and narrowing", () => {
  const rows = [{ k: "Junior", r: "user" }, { k: "Junior", r: "admin" }, { k: "Main", r: "user" }, { k: "", r: "user" }];
  it("counts the options from the rows, most common first, skipping blanks", () => {
    expect(facetOptions(rows, (r) => r.k)).toEqual([{ value: "Junior", label: "Junior", count: 2 }, { value: "Main", label: "Main", count: 1 }]);
    expect(facetOptions(rows, (r) => r.r, (v) => v.toUpperCase())[0]).toEqual({ value: "user", label: "USER", count: 3 });
  });
  it("keeps rows that match every facet with something ticked", () => {
    const getters = { kitchen: (r) => r.k, role: (r) => r.r };
    expect(applyMulti(rows, { kitchen: [], role: [] }, getters).length).toBe(4);
    expect(applyMulti(rows, { kitchen: ["Junior"], role: [] }, getters).length).toBe(2);
    expect(applyMulti(rows, { kitchen: ["Junior", "Main"], role: ["user"] }, getters).length).toBe(2);
  });
  it("handles a row with several values (an order on more than one kitchen)", () => {
    const orders = [{ k: ["A", "B"] }, { k: ["B"] }, { k: [] }];
    expect(facetOptions(orders, (o) => o.k)).toEqual([{ value: "B", label: "B", count: 2 }, { value: "A", label: "A", count: 1 }]);
    expect(applyMulti(orders, { kitchen: ["A"] }, { kitchen: (o) => o.k }).length).toBe(1);
    expect(applyMulti(orders, { kitchen: ["A", "B"] }, { kitchen: (o) => o.k }).length).toBe(2);
  });
  it("counts what is narrowing the list", () => {
    expect(activeCount({ a: ["x", "y"], b: [] }, { from: "2026-11-01", to: "" })).toBe(3);
    expect(activeCount()).toBe(0);
  });
});

describe("chips", () => {
  it("makes one removable chip per ticked value and per plain value", () => {
    const groups = [{ key: "kitchen", chip: "", options: [{ value: "a", label: "Main Kitchen" }] }, { key: "role", chip: "Role", options: [{ value: "user", label: "Kitchen" }] }];
    const chips = buildChips({ groups, multi: { kitchen: ["a"], role: ["user", "zzz"] }, scalar: { from: "2026-11-01", to: "" }, scalarLabels: { from: (v) => `From ${v}` } });
    expect(chips.map((c) => c.label)).toEqual(["Main Kitchen", "Role Kitchen", "Role zzz", "From 2026-11-01"]);
    expect(chips[0]).toMatchObject({ kind: "multi", name: "kitchen", value: "a" });
    expect(chips.at(-1)).toMatchObject({ kind: "scalar", name: "from" });
  });
});
