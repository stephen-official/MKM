import { describe, expect, it } from "vitest";
import { adminExpiryFor, arrivingLines, emptyProblem, emptyReceipt, expiryFromChip, receiptKeyOf, receiptPayload, receiptProblems, receiptReady, usableQty } from "./receiving.js";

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
    expect(receiptProblems(line("Rice"), ready({ expiryDate: "2026-10-01" }), today)).toEqual(["Expiry date has passed. Mark it as a problem instead"]);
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

  it("reads the usable quantity, blank as 0 and a non-number as unknown", () => {
    expect([usableQty(null), usableQty({ receivedQty: "" }), usableQty({ receivedQty: "6.5" }), usableQty({ receivedQty: "abc" }), usableQty({ receivedQty: "-1" })]).toEqual([null, 0, 6.5, null, null]);
  });

  it("checks a problem report the way the server does, and the label photo becomes optional", () => {
    const withProblem = (problem, extra = {}) => ready({ photos: { goods: "/uploads/receipts/g.jpg", label: "" }, problem: { ...emptyProblem(), ...problem }, ...extra });
    const rice = line("Rice"); // ordered 10
    expect(receiptProblems(rice, withProblem({}), today)).toEqual(["What went wrong"]);
    expect(receiptProblems(rice, withProblem({ reason: "short", receivedQty: "6" }), today)).toEqual([]);
    expect(receiptProblems(rice, withProblem({ reason: "short", receivedQty: "10" }), today)).toEqual(["Less than 10 must have arrived"]);
    expect(receiptProblems(rice, withProblem({ reason: "excess", receivedQty: "10" }), today)).toEqual(["More than 10 must have arrived"]);
    expect(receiptProblems(rice, withProblem({ reason: "wrong_item", receivedQty: "2" }), today)).toEqual(["Enter 0 usable: a wrong item cannot be added as this product"]);
    expect(receiptProblems(rice, withProblem({ reason: "damaged", receivedQty: "x" }), today)).toEqual(["How much usable stock arrived"]);
    // An expiry date is needed only for a usable part, and a passed date is no longer a blocker once it is a problem.
    expect(receiptProblems(rice, withProblem({ reason: "damaged", receivedQty: "0" }, { expiryDate: "" }), today)).toEqual([]);
    expect(receiptProblems(rice, withProblem({ reason: "damaged", receivedQty: "3" }, { expiryDate: "" }), today)).toEqual(["Expiry date for the usable part"]);
    expect(receiptProblems(rice, withProblem({ reason: "expired", receivedQty: "0" }, { expiryDate: "2026-10-01" }), today)).toEqual([]);
  });

  it("sends a problem with the usable quantity, leaving blanks out", () => {
    const form = ready({ problem: { reason: "short", receivedQty: "6", note: " torn ", voiceNoteUrl: "" } });
    expect(receiptPayload([line("Rice")], { Rice: form }).items[0].problem).toEqual({ reason: "short", receivedQtyBaseUnit: 6, note: "torn", voiceNoteUrl: undefined });
    expect(receiptPayload([line("Rice")], { Rice: ready() }).items[0].problem).toBeUndefined();
  });
});
