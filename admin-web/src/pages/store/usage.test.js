import { describe, expect, it } from "vitest";
import { isQuantityText, noUsagePayload, noUsageProblems, usableRows, usageLines, usagePayload, usageProblems } from "./usage.js";

const row = (id, name, qty, symbol = "kg") => ({ _id: id, stockItemId: { name, unitId: { symbol } }, qtyBaseUnit: qty });
const rows = [row("s2", "Rice", 20), row("s1", "Atta", 5), row("s3", "Salt", 0)];

describe("recording usage for a kitchen", () => {
  it("lists only what is in stock, A–Z", () => {
    expect(usableRows(rows).map((r) => r._id)).toEqual(["s1", "s2"]);
  });

  it("sends only the rows given an amount above zero", () => {
    expect(usageLines(rows, { s1: "2.5", s2: "0", s3: "" })).toEqual([{ stockRecordId: "s1", qtyBaseUnit: 2.5 }]);
    expect(usagePayload("k1", "2026-10-20", rows, { s1: "2.5" })).toEqual({ godownId: "k1", date: "2026-10-20", items: [{ stockRecordId: "s1", qtyBaseUnit: 2.5 }] });
  });

  it("says what is wrong in plain words", () => {
    expect(usageProblems(rows, {}, "2026-10-20", "2026-10-20")).toEqual(["Enter an amount for at least one item"]);
    expect(usageProblems(rows, { s1: "6" }, "2026-10-20", "2026-10-20")).toEqual(["Atta: only 5 kg in stock"]);
    expect(usageProblems(rows, { s1: "1" }, "", "2026-10-20")).toEqual(["Choose the day"]);
    expect(usageProblems(rows, { s1: "1" }, "2026-10-21", "2026-10-20")).toEqual(["That day has not happened yet"]);
    expect(usageProblems(rows, { s1: "5", s2: "0.5" }, "2026-10-20", "2026-10-20")).toEqual([]);
  });

  it("accepts only digits and up to three decimals while typing", () => {
    expect(["", "5", "5.", "5.25", "0.125"].every(isQuantityText)).toBe(true);
    expect(["abc", "5.1234", "-1", "1,5"].some(isQuantityText)).toBe(false);
  });
});

describe("marking a day as no usage for a kitchen", () => {
  const today = "2026-10-20";
  it("wants a day in the last 30, a reason, and a note for Other", () => {
    expect(noUsageProblems({ date: "2026-10-20", reason: "closed", note: "" }, today)).toEqual([]);
    expect(noUsageProblems({ date: "2026-10-21", reason: "closed" }, today)).toEqual(["That day has not happened yet"]);
    expect(noUsageProblems({ date: "2026-09-20", reason: "closed" }, today)).toEqual(["Only the last 30 days can be marked"]);
    expect(noUsageProblems({ date: "2026-09-21", reason: "closed" }, today)).toEqual([]);
    expect(noUsageProblems({ date: "2026-10-20", reason: "" }, today)).toEqual(["Choose a reason"]);
    expect(noUsageProblems({ date: "2026-10-20", reason: "other", note: "  " }, today)).toEqual(["Say what happened"]);
  });
  it("sends a trimmed note", () => {
    expect(noUsagePayload({ date: "2026-10-20", reason: "other", note: " power cut " })).toEqual({ date: "2026-10-20", reason: "other", note: "power cut" });
  });
});
