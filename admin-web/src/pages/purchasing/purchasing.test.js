import { describe, expect, it } from "vitest";
import { isLate, orderName, ordersUnder, purchasingTab, purchasingWord, wordCounts } from "./purchasing.js";

const now = new Date("2026-11-18T06:00:00Z");
const line = (extra = {}) => ({ approvedAt: "2026-11-10T00:00:00Z", ...extra });
const share = (items, extra = {}) => ({ godownId: { name: "K" }, items, ...extra });
const order = (status, contributions = [share([line()])], extra = {}) => ({ status, contributions, ...extra });
const sent = { dispatchedAt: "2026-11-17T00:00:00Z" };

describe("purchasing tabs", () => {
  it("puts each order on the tab where its next job is done", () => {
    expect(purchasingTab(order("open"))).toBe("planning");
    expect(purchasingTab(order("closed"))).toBe("planning");
    expect(purchasingTab(order("approved"))).toBe("orders");
    expect(purchasingTab(order("ordered"))).toBe("distribution");
    expect(purchasingTab(order("cancelled"))).toBe("distribution");
  });

  it("names the word a placed order falls under", () => {
    expect(purchasingWord(order("ordered"), now)).toBe("toSend");
    // One kitchen sent, another not yet: still something to send.
    expect(purchasingWord(order("ordered", [share([line(sent)]), share([line()])]), now)).toBe("toSend");
    expect(purchasingWord(order("ordered", [share([line(sent)])]), now)).toBe("onTheWay");
    expect(purchasingWord(order("ordered", [share([line({ ...sent, ticketId: "t1" })])]), now)).toBe("problem");
    expect(purchasingWord(order("ordered", [share([line()], { deliveredAt: "2026-11-18T00:00:00Z" })]), now)).toBe("delivered");
    expect(purchasingWord(order("ordered", [share([line()])], { completedAt: "2026-11-18T00:00:00Z" }), now)).toBe("delivered");
    expect(purchasingWord(order("cancelled"), now)).toBe("cancelled");
  });

  it("flags an order late only while its goods have not been sent", () => {
    const past = { neededBy: "2026-11-03T00:00:00Z" };
    expect(isLate(order("closed", undefined, past), now)).toBe(true);
    expect(isLate(order("approved", undefined, past), now)).toBe(true);
    expect(isLate(order("ordered", undefined, past), now)).toBe(true);
    expect(isLate(order("ordered", [share([line(sent)])], past), now)).toBe(false);
    expect(isLate(order("cancelled", undefined, past), now)).toBe(false);
    expect(isLate(order("closed", undefined, { neededBy: "2026-11-20T00:00:00Z" }), now)).toBe(false);
  });

  it("counts each word of a tab and lists the orders under one word", () => {
    const orders = [order("open", undefined, { _id: "a" }), order("closed", undefined, { _id: "b" }), order("closed", undefined, { _id: "c" }), order("approved", undefined, { _id: "d" })];
    expect(wordCounts(orders, "planning", now)).toEqual({ all: 3, open: 1, closed: 2 });
    expect(wordCounts(orders, "orders", now)).toEqual({ all: 1, toPlace: 1 });
    expect(ordersUnder(orders, "planning", "closed", now).map((o) => o._id)).toEqual(["b", "c"]);
    expect(ordersUnder(orders, "planning", "all", now).map((o) => o._id)).toEqual(["a", "b", "c"]);
  });

  it("gives an order one name everywhere", () => {
    expect(orderName({ title: "Diwali stock", neededBy: "2026-11-03T00:00:00Z" })).toBe("Diwali stock");
    expect(orderName({ neededBy: "2026-11-03T00:00:00Z" })).toBe("Order for Tue, 3 Nov");
  });
});
