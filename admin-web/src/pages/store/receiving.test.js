import { describe, expect, it } from "vitest";
import { adminExpiryFor, arrivingLines, emptyReceipt, expiryFromChip, receiptKeyOf, receiptPayload, receiptProblems, receiptReady } from "./receiving.js";

const today = "2026-10-20";
const product = (id, extra = {}) => ({ _id: id, name: id, ...extra });
const line = (id, extra = {}, productExtra = {}) => ({ stockItemId: product(id, productExtra), qtyBaseUnit: 10, ...extra });
const sent = (id, extra = {}, productExtra = {}) => line(id, { dispatchedAt: "2026-10-19T00:00:00Z", approvedAt: "x", ...extra }, productExtra);
const ready = (extra = {}) => ({ ...emptyReceipt("2030-01-31"), photos: { goods: "/uploads/receipts/g.jpg", label: "/uploads/receipts/l.jpg" }, ...extra });

describe("receiving a delivery for a kitchen", () => {
  it("takes in only the lines on the way, of an ordered order", () => {
    const share = { items: [sent("Rice"), line("Dal"), sent("Oil", { deliveredAt: "2026-10-20T00:00:00Z" }), sent("Salt", { rejectedAt: "x" })] };
    expect(arrivingLines({ status: "ordered" }, share).map((l) => l.stockItemId.name)).toEqual(["Rice"]);
    expect(arrivingLines({ status: "approved" }, share)).toEqual([]);
    expect(arrivingLines({ status: "ordered" }, null)).toEqual([]);
  });

  it("keeps one form per product and pack", () => {
    expect(receiptKeyOf(line("Rice"))).toBe("Rice");
    expect(receiptKeyOf(line("Rice", { packId: "p1" }))).toBe("Rice:p1");
  });

  it("counts chips from today, landing on the last day of a short month", () => {
    expect(expiryFromChip("1w", today)).toBe("2026-10-27");
    expect(expiryFromChip("1m", today)).toBe("2026-11-20");
    expect(expiryFromChip("1m", "2026-01-31")).toBe("2026-02-28");
    expect(expiryFromChip("1y", "2026-02-28")).toBe("2027-02-28");
    expect(expiryFromChip("nope", today)).toBe("");
  });

  it("starts from the expiry the central store set, if any", () => {
    const order = { expiryByProduct: [{ stockItemId: "Rice", expiryDate: "2027-03-01" }] };
    expect(adminExpiryFor(order, line("Rice"))).toBe("2027-03-01");
    expect(adminExpiryFor(order, line("Dal"))).toBe("");
  });

  it("says in plain words what is still missing", () => {
    expect(receiptProblems(line("Rice"), emptyReceipt(), today)).toEqual(["Photo of the goods", "Photo of the label", "Expiry date"]);
    expect(receiptProblems(line("Salt", {}, { expiryRequired: false }), { ...emptyReceipt(), photos: ready().photos }, today)).toEqual([]);
    expect(receiptProblems(line("Rice"), ready({ expiryDate: "2026-10-01" }), today)).toEqual(["Expiry date has passed, so it cannot be accepted"]);
    expect(receiptProblems(line("Rice"), ready({ mfgDate: "2026-12-01" }), today)).toEqual(["Manufacture date is in the future"]);
    expect(receiptProblems(line("Rice"), ready(), today)).toEqual([]);
  });

  it("is ready only when every arriving line is, and never for nothing", () => {
    const lines = [line("Rice"), line("Dal")];
    expect(receiptReady(lines, { Rice: ready(), Dal: ready() }, today)).toBe(true);
    expect(receiptReady(lines, { Rice: ready(), Dal: emptyReceipt() }, today)).toBe(false);
    expect(receiptReady([], {}, today)).toBe(false);
  });

  it("builds the body the server expects, leaving blanks out", () => {
    const body = receiptPayload([line("Rice", { packId: "p1" })], { "Rice:p1": ready({ lotNumber: " B-4471 ", storage: "fridge" }) });
    expect(body).toEqual({ items: [{
      stockItemId: "Rice", packId: "p1", photos: { goods: "/uploads/receipts/g.jpg", label: "/uploads/receipts/l.jpg" },
      expiryDate: "2030-01-31", mfgDate: undefined, lotNumber: "B-4471", storage: "fridge"
    }] });
  });
});
