import { describe, expect, it } from "vitest";
import { adjustErrors, adjustMessage, adjustPayload, historyLine, levelError, newTotal } from "./adjust.js";

describe("adjust helpers", () => {
  it("works out the new total without float noise", () => {
    expect(newTotal(0.1, 0.2)).toBe(0.3);
    expect(newTotal(12, -3)).toBe(9);
  });
  it("asks for a kitchen, a non-zero amount and a reason", () => {
    expect(adjustErrors({ kitchenId: "", change: "", reason: "" }, 12)).toEqual({
      kitchenId: "Choose the kitchen.", change: "Enter how much to add (like 12) or take away (like -3).", reason: "Write a short reason, for example: stocktake correction."
    });
    expect(adjustErrors({ kitchenId: "k", change: "0", reason: "stocktake" }, 12).change).toMatch(/Enter how much/);
    expect(adjustErrors({ kitchenId: "k", change: "abc", reason: "stocktake" }, 12).change).toMatch(/Enter how much/);
    expect(adjustErrors({ kitchenId: "k", change: "3", reason: "stocktake" }, 12)).toEqual({});
  });
  it("refuses taking away more than is there", () => {
    expect(adjustErrors({ kitchenId: "k", change: "-13", reason: "spoiled" }, 12).change).toBe("Only 12 in stock, so you cannot take away 13.");
    expect(adjustErrors({ kitchenId: "k", change: "-12", reason: "spoiled" }, 12)).toEqual({});
  });
  it("builds the request with a number and a trimmed reason", () => {
    expect(adjustPayload({ kitchenId: "k", stockItemId: "p", change: " -3 ", reason: "  spoiled " })).toEqual({ godownId: "k", stockItemId: "p", changeBaseUnit: -3, reason: "spoiled" });
  });
  it("checks the low-stock level box", () => {
    expect(levelError("")).toBe("");
    expect(levelError("0")).toBe("");
    expect(levelError("5.5")).toBe("");
    expect(levelError("-1")).toMatch(/0 or more/);
    expect(levelError("x")).toMatch(/0 or more/);
  });
  it("uses the server's message, else a plain fallback", () => {
    expect(adjustMessage({ response: { data: { code: "INSUFFICIENT_STOCK", message: "Only 5 in stock." } } })).toBe("Only 5 in stock.");
    expect(adjustMessage(new Error("Network Error"))).toMatch(/connection/);
  });
  it("turns a ledger row into a signed line", () => {
    expect(historyLine({ type: "ADJUSTMENT", reference: "Spoiled", qtyIn: 0, qtyOut: 2, balance: 10, date: "2026-11-16" })).toMatchObject({ change: -2, kind: "Adjusted", note: "Spoiled", balance: 10 });
    expect(historyLine({ type: "CONSUMPTION", reference: "CONSUMED", qtyIn: 0, qtyOut: 1, balance: 9 })).toMatchObject({ change: -1, kind: "Used", note: "" });
    expect(historyLine({ type: "RECEIVED", reference: "PO-12", qtyIn: 5, qtyOut: 0, balance: 14 })).toMatchObject({ change: 5, kind: "Received", note: "PO-12" });
  });
});
