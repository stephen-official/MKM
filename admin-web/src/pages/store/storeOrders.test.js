import { describe, expect, it } from "vitest";
import { canAddKitchens, canLeave, kitchenNamesOf, kitchensToJoin, matchesSearch, orderProgress, ordersIn, viewCounts, viewOf } from "./storeOrders.js";

const now = new Date("2026-10-20T06:00:00Z");
const line = (extra = {}) => ({ approvedAt: "2026-10-18T00:00:00Z", ...extra });
const share = (items, extra = {}) => ({ godownId: { name: "K" }, items, ...extra });
const order = (status, contributions = [], extra = {}) => ({ status, contributions, ...extra });

describe("store orders", () => {
  it("places an order on the five steps from its status and its kitchens' deliveries", () => {
    expect(orderProgress(order("open", [], { closesAt: "2026-10-22T06:00:00Z" }), now)).toEqual({ step: 0, caption: "Open to join · 2 days left" });
    expect(orderProgress(order("closed"), now)).toEqual({ step: 1, caption: "Needs approval" });
    expect(orderProgress(order("approved"), now).step).toBe(1);
    expect(orderProgress(order("cancelled"), now)).toEqual({ step: null, caption: "Cancelled" });
    expect(orderProgress(order("ordered", [share([line()])]), now)).toEqual({ step: 2, caption: "Ordered" });
    expect(orderProgress(order("ordered", [share([line({ dispatchedAt: "2026-10-19T00:00:00Z" })])]), now)).toEqual({ step: 3, caption: "Dispatched" });
    expect(orderProgress(order("ordered", [share([line()], { deliveredAt: "2026-10-20T00:00:00Z" }), share([line({ rejectedAt: "x" })])]), now)).toEqual({ step: 4, caption: "Delivered" });
  });

  it("is delivered only when every kitchen that is still wanted has received", () => {
    const done = share([line()], { deliveredAt: "2026-10-20T00:00:00Z" });
    const waiting = share([line()]);
    expect(viewOf(order("ordered", [done, waiting]), now)).toBe("ongoing");
    expect(viewOf(order("ordered", [done]), now)).toBe("delivered");
  });

  it("lists ongoing orders soonest-needed first and the rest newest first, and counts each view", () => {
    const orders = [
      order("closed", [], { _id: "late", neededBy: "2026-11-09T00:00:00Z" }),
      order("open", [], { _id: "soon", neededBy: "2026-10-25T00:00:00Z", closesAt: "2026-10-22T00:00:00Z" }),
      order("closed", [], { _id: "nodate" }),
      order("cancelled", [], { _id: "old", updatedAt: "2026-10-01T00:00:00Z" }),
      order("cancelled", [], { _id: "new", updatedAt: "2026-10-10T00:00:00Z" })
    ];
    expect(ordersIn(orders, "ongoing", now).map((o) => o._id)).toEqual(["soon", "late", "nodate"]);
    expect(ordersIn(orders, "cancelled", now).map((o) => o._id)).toEqual(["new", "old"]);
    expect(viewCounts(orders, now)).toEqual({ ongoing: 3, delivered: 0, cancelled: 2 });
  });

  it("lets kitchens be added only while the order is open, and only those not on it yet", () => {
    const order = { status: "open", createdByGodown: { _id: "a" }, contributions: [{ godownId: { _id: "a" } }, { godownId: "b" }] };
    const kitchens = [{ _id: "c", name: "Zed" }, { _id: "a", name: "A" }, { _id: "b", name: "B" }, { _id: "d", name: "Off", active: false }, { _id: "e", name: "East" }];
    expect(kitchensToJoin(order, kitchens).map((k) => k._id)).toEqual(["e", "c"]);
    expect(canAddKitchens(order)).toBe(true);
    expect(canAddKitchens({ status: "closed" })).toBe(false);
  });

  it("lets a kitchen leave unless it opened the order, it is closed, or something is approved", () => {
    const order = { status: "open", createdByGodown: { _id: "a" } };
    expect(canLeave(order, { godownId: { _id: "b" }, items: [{}] })).toBe(true);
    expect(canLeave(order, { godownId: { _id: "a" }, items: [{}] })).toBe(false);
    expect(canLeave(order, { godownId: { _id: "b" }, approvedAt: "x", items: [] })).toBe(false);
    expect(canLeave(order, { godownId: { _id: "b" }, items: [{ approvedAt: "x" }] })).toBe(false);
    expect(canLeave({ ...order, status: "closed" }, { godownId: { _id: "b" }, items: [] })).toBe(false);
  });
});

describe("store orders toolbar", () => {
  const o = order("open", [{ godownId: { name: "Junior Kitchen" }, items: [] }, { godownId: { name: "Main Kitchen" }, items: [] }, { godownId: { name: "Junior Kitchen" }, items: [] }], { orderNo: "PO-0042", createdByGodown: { name: "Central Store" } });
  it("lists each kitchen on an order once", () => {
    expect(kitchenNamesOf(o)).toEqual(["Junior Kitchen", "Main Kitchen"]);
    expect(kitchenNamesOf(undefined)).toEqual([]);
  });
  it("searches the title, number, starter, kitchens and items, ignoring case", () => {
    expect(matchesSearch(o, "", "Order for Mon")).toBe(true);
    expect(matchesSearch(o, "po-0042", "Order for Mon")).toBe(true);
    expect(matchesSearch(o, "central", "")).toBe(true);
    expect(matchesSearch(o, "main kit", "")).toBe(true);
    expect(matchesSearch(o, "rice", "", ["Basmati Rice"])).toBe(true);
    expect(matchesSearch(o, "dal", "", ["Basmati Rice"])).toBe(false);
  });
});
