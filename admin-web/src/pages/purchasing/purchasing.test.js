import { describe, expect, it } from "vitest";
import { KITCHEN_WORDS, priceTotal, rupees, startingPrices, businessDay, dayLabel, defaultDeliverBy, orderedTile, isLate, lastSupplierByProduct, orderExportRows, startingSuppliers, kitchenLines, kitchenRows, kitchenWord, orderName, ordersUnder, planningAction, planningOrder, purchasingTab, purchasingWord, wordCounts } from "./purchasing.js";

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
    // Bought: stays on Purchasing until something is sent to a kitchen (Anand, 2026-11-20).
    expect(purchasingTab(order("ordered"))).toBe("orders");
    expect(purchasingTab(order("ordered", [share([line(sent)]), share([line()])]))).toBe("distribution");
    expect(purchasingTab(order("ordered", undefined, { completedAt: "2026-11-18T00:00:00Z" }))).toBe("distribution");
    expect(purchasingTab(order("cancelled"))).toBe("distribution");
  });

  it("names the word a placed order falls under", () => {
    expect(purchasingWord(order("approved"), now)).toBe("toBuy");
    expect(purchasingWord(order("ordered"), now)).toBe("bought");
    // Prices approved: it moves to Distribution to be sent (Anand, 2026-11-20).
    expect(purchasingWord(order("ordered", undefined, { pricesApprovedAt: "2026-11-18T00:00:00Z" }), now)).toBe("toSend");
    expect(purchasingTab(order("ordered", undefined, { pricesApprovedAt: "2026-11-18T00:00:00Z" }))).toBe("distribution");
    // A rejected line that was never sent does not hold an order on Purchasing.
    expect(purchasingWord(order("ordered", [share([line(sent), line({ rejectedAt: "2026-11-11T00:00:00Z" })])]), now)).toBe("onTheWay");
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
    expect(wordCounts(orders, "orders", now)).toEqual({ all: 1, toBuy: 1, bought: 0 });
    expect(ordersUnder(orders, "planning", "closed", now).map((o) => o._id)).toEqual(["b", "c"]);
    expect(ordersUnder(orders, "planning", "all", now).map((o) => o._id)).toEqual(["a", "b", "c"]);
  });

  it("gives an order one name everywhere", () => {
    expect(orderName({ title: "Diwali stock", neededBy: "2026-11-03T00:00:00Z" })).toBe("Diwali stock");
    expect(orderName({ neededBy: "2026-11-03T00:00:00Z" })).toBe("Order for Tue, 3 Nov");
  });
});

describe("planning cards", () => {
  // now = 18 Nov 2026, 11:30 in India.
  const plan = (id, status, extra = {}) => ({ id, status, contributions: [], ...extra });
  it("sorts urgent, then late, then needs approval, then soonest needed-by, no date last", () => {
    const orders = [
      plan("open-soon", "open", { neededBy: "2026-11-19T06:00:00Z", closesAt: "2026-11-18T12:00:00Z" }),
      plan("closed-later", "closed", { neededBy: "2026-11-25T06:00:00Z" }),
      plan("no-date", "closed"),
      plan("late", "open", { neededBy: "2026-11-15T06:00:00Z", closesAt: "2026-11-18T12:00:00Z" }),
      plan("urgent", "open", { neededBy: "2026-11-30T06:00:00Z", emergency: true, closesAt: "2026-11-18T12:00:00Z" }),
      plan("closed-soon", "closed", { neededBy: "2026-11-20T06:00:00Z" }),
    ];
    expect([...orders].sort(planningOrder(now)).map((o) => o.id)).toEqual(["urgent", "late", "closed-soon", "closed-later", "no-date", "open-soon"]);
  });
  it("lists kitchens by how many items they added, three at most", () => {
    const kitchen = (name, n) => share(Array.from({ length: n }, () => line()), { godownId: { name } });
    expect(kitchenLines({ contributions: [kitchen("A", 1), kitchen("B", 4), kitchen("C", 2), kitchen("D", 2)] })).toEqual({
      shown: [{ name: "B", items: 4 }, { name: "C", items: 2 }, { name: "D", items: 2 }], more: 1,
    });
  });
  it("says what the admin should do", () => {
    expect(planningAction(plan("x", "closed"), now)).toEqual({ text: "Check the items and approve", act: true });
    expect(planningAction(plan("y", "open", { closesAt: "2026-11-18T11:00:00Z" }), now)).toEqual({ text: "Kitchens are still adding items · 5 h left", act: false });
    expect(planningAction(plan("z", "approved"), now)).toEqual({ text: "Choose the suppliers and send each one its sheet", act: true });
    expect(planningAction(plan("b", "ordered"), now)).toEqual({ text: "Check the prices and approve them", act: true });
  });
});

describe("planning popup kitchens", () => {
  const item = (name) => ({ stockItemId: { name } });
  const kitchen = (id, name, items, extra = {}) => ({ godownId: { _id: id, name }, items: items.map(item), ...extra });
  const order = { contributions: [
    kitchen("a", "Junior Kitchen", ["Rice", "Dal"]),
    kitchen("b", "Main Kitchen", ["Salt"], { approvedAt: "2026-11-18T00:00:00Z" }),
    kitchen("c", "Central Store", ["Oil"], { rejectedAt: "2026-11-18T00:00:00Z", approvedAt: null }),
  ] };
  const names = (result) => result.rows.map((share) => share.godownId.name);
  it("puts each kitchen under one word", () => {
    expect(order.contributions.map(kitchenWord)).toEqual(["waiting", "approved", "rejected"]);
    expect(KITCHEN_WORDS.map((w) => w.value)).toEqual(["all", "waiting", "approved", "rejected"]);
  });
  it("filters by word, ticked kitchens and search, and counts over the ticked kitchens", () => {
    expect(kitchenRows(order)).toMatchObject({ counts: { all: 3, waiting: 1, approved: 1, rejected: 1 } });
    expect(names(kitchenRows(order, { word: "waiting" }))).toEqual(["Junior Kitchen"]);
    expect(kitchenRows(order, { kitchens: ["a", "b"] }).counts).toEqual({ all: 2, waiting: 1, approved: 1, rejected: 0 });
    expect(names(kitchenRows(order, { query: "dal" }))).toEqual(["Junior Kitchen"]);
    expect(names(kitchenRows(order, { query: "central" }))).toEqual(["Central Store"]);
    expect(names(kitchenRows(order, { kitchens: [] }))).toEqual([]);
  });
});

describe("purchasing popup: suppliers and sheets", () => {
  const rice = { _id: "rice", name: "Rice", unitId: { symbol: "kg" } };
  const dal = { _id: "dal", name: "Dal", unitId: { symbol: "kg" } };
  it("remembers the supplier last saved for each item on approved or bought orders, newest change first", () => {
    const orders = [
      { _id: "old", status: "ordered", updatedAt: "2026-11-01T00:00:00Z", supplierId: "s-old", contributions: [share([{ stockItemId: rice }, { stockItemId: dal }])] },
      { _id: "new", status: "approved", updatedAt: "2026-11-10T00:00:00Z", supplierId: null, supplierByProduct: [{ stockItemId: "rice", supplierId: { _id: "s-new" } }], contributions: [share([{ stockItemId: rice }])] },
      { _id: "skip", status: "closed", updatedAt: "2026-11-12T00:00:00Z", supplierId: "s-x", contributions: [share([{ stockItemId: dal }])] },
      { _id: "self", status: "ordered", updatedAt: "2026-11-15T00:00:00Z", supplierId: "s-self", contributions: [share([{ stockItemId: dal }])] },
    ];
    expect(lastSupplierByProduct(orders, "self")).toEqual({ rice: "s-new", dal: "s-old" });
  });
  it("starts each item on its saved supplier, else the order's, else the last one used", () => {
    const combinedItems = [{ stockItemId: rice }, { stockItemId: dal }, { stockItemId: { _id: "oil" } }];
    expect(startingSuppliers({ combinedItems, supplierByProduct: [{ stockItemId: "rice", supplierId: "s1" }] }, { dal: "s2" })).toEqual({ rice: "s1", dal: "s2", oil: "" });
    expect(startingSuppliers({ combinedItems, supplierId: "s9" }, { dal: "s2" })).toEqual({ rice: "s9", dal: "s9", oil: "s9" });
  });
  it("asks for delivery one day before needed-by, in India time", () => {
    // 1 Dec 2026, 00:30 in India is still 30 Nov in UTC.
    expect(defaultDeliverBy("2026-11-30T19:00:00Z")).toBe("2026-11-30");
    expect(defaultDeliverBy("2026-12-01T06:00:00Z")).toBe("2026-11-30");
    expect(defaultDeliverBy("2026-03-01T06:00:00Z")).toBe("2026-02-28");
    expect(defaultDeliverBy(null)).toBe("");
    expect(dayLabel("2026-11-30")).toBe("Mon 30 Nov 2026");
    expect(dayLabel("")).toBe("");
    expect(businessDay("2026-11-30T19:00:00Z")).toBe("2026-12-01");
    expect(businessDay(null)).toBe("");
  });
  it("exports all items, one supplier's or one kitchen's, totalled and kept apart by pack", () => {
    const o = { contributions: [
      share([{ stockItemId: rice, qtyBaseUnit: 10 }, { stockItemId: rice, packId: "p", packName: "25 kg bag", packQuantity: 2, qtyBaseUnit: 50 }, { stockItemId: dal, qtyBaseUnit: 4 }], { godownId: { _id: "kA", name: "Kitchen A" } }),
      share([{ stockItemId: rice, qtyBaseUnit: 5 }, { stockItemId: dal, qtyBaseUnit: 9, rejectedAt: "x" }, { stockItemId: { _id: "oil", name: "Oil" }, qtyBaseUnit: 1 }], { godownId: { _id: "kB", name: "Kitchen B" } }),
    ] };
    const chosen = { rice: "s1", dal: "s2", oil: "" };
    const suppliers = [{ _id: "s1", name: "Kurnool Traders" }, { _id: "s2", name: "Anand Stores" }];
    const brief = (rows) => rows.map((r) => [r.kitchen, r.item, r.qty, r.unit, r.supplier]);
    expect(brief(orderExportRows(o, chosen, suppliers))).toEqual([
      ["", "Dal", 4, "kg", "Anand Stores"], ["", "Oil", 1, "", "Not chosen"], ["", "Rice", 2, "25 kg bag", "Kurnool Traders"], ["", "Rice", 15, "kg", "Kurnool Traders"],
    ]);
    expect(brief(orderExportRows(o, chosen, suppliers, { view: "supplier", supplierId: "s1" }))).toEqual([
      ["", "Rice", 2, "25 kg bag", "Kurnool Traders"], ["", "Rice", 15, "kg", "Kurnool Traders"],
    ]);
    expect(brief(orderExportRows(o, chosen, suppliers, { view: "kitchen", godownId: "kB" }))).toEqual([
      ["Kitchen B", "Oil", 1, "", "Not chosen"], ["Kitchen B", "Rice", 5, "kg", "Kurnool Traders"],
    ]);
  });
});

describe("planning tile", () => {
  it("shows the day the order was started, in India time", () => {
    const now = new Date("2026-11-18T06:00:00Z");
    expect(orderedTile({ createdAt: "2026-11-17T19:00:00Z" }, now)).toEqual({ month: "NOV", day: "18", weekday: "WED", note: "Today", tone: "blue" });
    expect(orderedTile({ createdAt: "2026-11-17T06:00:00Z" }, now).note).toBe("Yesterday");
    expect(orderedTile({ createdAt: "2026-11-10T06:00:00Z" }, now).note).toBe("8 days ago");
    expect(orderedTile({}, now).tone).toBe("grey");
  });
});

describe("prices on a bought order", () => {
  it("are per base unit: bags count in kg; each item starts on its saved price, else Master data's price per unit", () => {
    const rice = { _id: "rice", name: "Rice", unitId: { symbol: "kg" } };
    const dal = { _id: "dal", name: "Dal", unitId: { symbol: "kg" } };
    const oil = { _id: "oil", name: "Oil" };
    const o = { prices: [{ stockItemId: "dal", price: 85 }], contributions: [share([
      { stockItemId: rice, qtyBaseUnit: 10 }, { stockItemId: rice, packId: "bag", packName: "25 kg bag", packQuantity: 2, qtyBaseUnit: 50 },
      { stockItemId: dal, qtyBaseUnit: 4 }, { stockItemId: oil, qtyBaseUnit: 1 }, { stockItemId: dal, qtyBaseUnit: 9, rejectedAt: "x" },
    ])] };
    const products = [{ _id: "rice", pricePerUnit: 50, packs: [{ _id: "bag", price: 1200 }] }, { _id: "dal", pricePerUnit: 80 }, { _id: "oil", pricePerUnit: null }];
    const start = startingPrices(o, products);
    expect(start).toEqual({ rice: 50, dal: 85, oil: "" });
    expect(priceTotal(o, start)).toBe(60 * 50 + 4 * 85);
  });
  it("shows rupees in Indian style", () => {
    expect(rupees(1250)).toBe("₹1,250");
    expect(rupees(52.5)).toBe("₹52.50");
    expect(rupees("")).toBe("");
  });
});
