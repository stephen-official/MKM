import { describe, expect, it } from "vitest";
import { KITCHEN_WORDS, updatePurpose, updateHint, addPendingUpdates, dropPendingUpdates, eventKey, pendingUpdates, notifyWorthy, whatsappShareUrl, needsAction, dispatchSummary, arrivalItems, arrivalPlan, splitSuggestion, priceTotal, readPriceSheet, rupees, startingPrices, businessDay, dayLabel, defaultDeliverBy, orderedTile, isLate, lastSupplierByProduct, orderExportRows, startingSuppliers, kitchenLines, kitchenRows, kitchenWord, orderName, ordersUnder, planningAction, planningOrder, purchasingTab, purchasingWord, wordCounts } from "./purchasing.js";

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
    // Rejected before approval stays on Planning; cancelled after approval goes to Distribution (Anand, 2026-11-24).
    expect(purchasingTab(order("cancelled", undefined, { cancelledFrom: "open" }))).toBe("planning");
    expect(purchasingTab(order("cancelled", undefined, { cancelledFrom: "closed" }))).toBe("planning");
    expect(purchasingWord(order("cancelled", undefined, { cancelledFrom: "closed" }), now)).toBe("rejected");
    expect(purchasingTab(order("cancelled", undefined, { cancelledFrom: "approved" }))).toBe("distribution");
    expect(purchasingWord(order("cancelled", undefined, { cancelledFrom: "ordered" }), now)).toBe("cancelled");
  });

  it("names the word a placed order falls under", () => {
    expect(purchasingWord(order("approved"), now)).toBe("toBuy");
    expect(purchasingWord(order("ordered"), now)).toBe("bought");
    // Prices approved: it moves to Distribution, first to check what arrived (Anand, 2026-11-20/21).
    expect(purchasingWord(order("ordered", undefined, { pricesApprovedAt: "2026-11-18T00:00:00Z" }), now)).toBe("toReceive");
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
    expect(wordCounts(orders, "planning", now)).toEqual({ all: 3, open: 1, closed: 2, rejected: 0 });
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
  it("puts rejected orders last, the most recently rejected first", () => {
    const orders = [
      plan("old-reject", "cancelled", { cancelledFrom: "open", updatedAt: "2026-11-10T00:00:00Z", emergency: true }),
      plan("open", "open", { neededBy: "2026-11-19T06:00:00Z", closesAt: "2026-11-18T12:00:00Z" }),
      plan("new-reject", "cancelled", { cancelledFrom: "closed", updatedAt: "2026-11-17T00:00:00Z" }),
      plan("closed", "closed", { neededBy: "2026-11-20T06:00:00Z" }),
    ];
    expect([...orders].sort(planningOrder(now)).map((o) => o.id)).toEqual(["closed", "open", "new-reject", "old-reject"]);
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
    expect(planningAction(plan("r", "cancelled", { cancelledFrom: "open", cancellationReason: "Not needed" }), now)).toEqual({ text: "Rejected: Not needed", act: false });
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

describe("price import", () => {
  const rice = { _id: "rice", name: "Rice", unitId: { symbol: "kg" } };
  const dal = { _id: "dal", name: "Toor Dal", unitId: { symbol: "kg" } };
  const order = { contributions: [share([{ stockItemId: rice, qtyBaseUnit: 10 }, { stockItemId: dal, qtyBaseUnit: 4 }])] };
  const intro = [["Purchase order"], ["Exported 21/11/2026, 10:00 IST"], ["Filters: …"], ["2 rows"], []];
  const header = ["Item", "Qty", "Unit", "Price (₹ per unit)", "Supplier", "Delivery address", "Deliver by"];
  it("takes the Price column by item name and ignores the other columns", () => {
    const result = readPriceSheet([...intro, header, ["Rice", 999, "kg", 52.5, "Someone else"], [" toor dal ", 4, "kg", "₹1,080"]], order, { rice: 50, dal: "" });
    expect(result.problems).toEqual([]);
    expect(result.changes).toEqual([
      { productId: "rice", item: "Rice", unit: "kg", before: 50, price: 52.5 },
      { productId: "dal", item: "Toor Dal", unit: "kg", before: null, price: 1080 },
    ]);
  });
  it("skips blank prices, counts unchanged ones, and lists what it cannot use by line", () => {
    const result = readPriceSheet([...intro, header, ["Rice", 10, "kg", 50], ["Toor Dal", 4, "kg", ""], ["Ghee", 1, "kg", 600], ["Rice", 10, "kg", 55], ["Toor Dal", 4, "kg", "free"]], order, { rice: 50, dal: 80 });
    expect(result.unchanged).toBe(1);
    expect(result.changes).toEqual([]);
    expect(result.problems).toEqual([
      "Line 9: Ghee is not on this order, so it was skipped.",
      "Line 10: Rice appears more than once with different prices; the first is used.",
      "Line 11: Toor Dal: “free” is not a price above 0.",
    ]);
  });
  it("says so when the file has no Price column", () => {
    expect(readPriceSheet([["Name", "Phone"]], order).problems[0]).toMatch(/not a purchase order export/);
  });
});

describe("distribution: yet to receive", () => {
  const approved = { pricesApprovedAt: "2026-11-19T00:00:00Z" };
  it("puts a bought order with approved prices under Yet to receive until what arrived is checked", () => {
    expect(purchasingTab(order("ordered", undefined, approved))).toBe("distribution");
    expect(purchasingWord(order("ordered", undefined, approved), now)).toBe("toReceive");
    expect(purchasingWord(order("ordered", undefined, { ...approved, arrivalCheckedAt: "2026-11-20T00:00:00Z" }), now)).toBe("toSend");
  });
  it("splits a short item in proportion, to 0.1 kg, leftovers to whoever asked most", () => {
    const lines = [{ key: "a", asked: 30 }, { key: "b", asked: 20 }];
    expect(splitSuggestion(lines, 40, "kg")).toEqual({ a: 24, b: 16 });
    expect(splitSuggestion([{ key: "a", asked: 10 }, { key: "b", asked: 10 }, { key: "c", asked: 10 }], 10, "kg")).toEqual({ a: 3.4, b: 3.3, c: 3.3 });
    expect(splitSuggestion([{ key: "a", asked: 3 }, { key: "b", asked: 2 }], 4, "pcs")).toEqual({ a: 3, b: 1 });
    expect(splitSuggestion(lines, 0, "kg")).toEqual({ a: 0, b: 0 });
  });
  it("splits bags in whole bags and leaves what cannot be split", () => {
    const bags = [{ key: "a", asked: 50, packSize: 25 }, { key: "b", asked: 50, packSize: 25 }];
    expect(splitSuggestion(bags, 75, "kg")).toEqual({ a: 50, b: 25 });
    expect(splitSuggestion(bags, 60, "kg")).toEqual({ a: 25, b: 25 });
  });
  it("lists each item with the kitchen lines that asked for it, rejected lines left out", () => {
    const rice = { _id: "rice", name: "Rice", unitId: { symbol: "kg" } };
    const o = { contributions: [
      share([{ stockItemId: rice, qtyBaseUnit: 30 }], { godownId: { _id: "kA", name: "Junior" } }),
      share([{ stockItemId: rice, qtyBaseUnit: 20 }, { stockItemId: rice, packId: "bag", packName: "25 kg bag", packSize: 25, packQuantity: 1, qtyBaseUnit: 25, rejectedAt: "x" }], { godownId: { _id: "kB", name: "Main" } }),
    ] };
    expect(arrivalItems(o)).toEqual([{ productId: "rice", item: "Rice", unit: "kg", ordered: 50, lines: [
      { key: "kA:base", godownId: "kA", packId: null, kitchen: "Junior", asked: 30, packSize: null, packName: "" },
      { key: "kB:base", godownId: "kB", packId: null, kitchen: "Main", asked: 20, packSize: null, packName: "" },
    ] }]);
  });
  it("plans the check: everything as ordered by default; a short item gets the suggested split, which can be changed", () => {
    const rice = { _id: "rice", name: "Rice", unitId: { symbol: "kg" } };
    const o = { contributions: [
      share([{ stockItemId: rice, qtyBaseUnit: 30 }], { godownId: { _id: "kA", name: "Junior" } }),
      share([{ stockItemId: rice, qtyBaseUnit: 20 }], { godownId: { _id: "kB", name: "Main" } }),
    ] };
    expect(arrivalPlan(o)).toMatchObject({ valid: true, short: [], items: [{ stockItemId: "rice", receivedQtyBaseUnit: 50 }] });
    const short = arrivalPlan(o, { received: { rice: "40" } });
    expect(short.items).toEqual([{ stockItemId: "rice", receivedQtyBaseUnit: 40, split: [{ godownId: "kA", packId: null, qtyBaseUnit: 24 }, { godownId: "kB", packId: null, qtyBaseUnit: 16 }] }]);
    const changed = arrivalPlan(o, { received: { rice: "40" }, split: { rice: { "kA:base": "30" } } });
    expect(changed.rows[0]).toMatchObject({ allocated: 46, problem: "The kitchens get 46 kg, more than the 40 kg that arrived." });
    expect(changed.valid).toBe(false);
    const lessGiven = arrivalPlan(o, { received: { rice: "40" }, split: { rice: { "kA:base": "20" } } });
    expect(lessGiven.rows[0]).toMatchObject({ allocated: 36, leftover: 4, problem: "" });
    expect(arrivalPlan(o, { received: { rice: "60" } }).rows[0].extra).toBe(10);
    expect(arrivalPlan(o, { received: { rice: "" } }).valid).toBe(false);
  });
  it("shows items already checked as recorded and leaves them out of what is sent next", () => {
    const rice = { _id: "rice", name: "Rice", unitId: { symbol: "kg" } };
    const dal = { _id: "dal", name: "Dal", unitId: { symbol: "kg" } };
    const o = {
      arrivals: [{ stockItemId: "dal", orderedQtyBaseUnit: 4, receivedQtyBaseUnit: 0 }],
      contributions: [share([{ stockItemId: rice, qtyBaseUnit: 30 }, { stockItemId: dal, qtyBaseUnit: 4, rejectedAt: "x" }], { godownId: { _id: "kA", name: "Junior" } })],
    };
    const plan = arrivalPlan(o);
    expect(plan.rows.map((row) => [row.item, Boolean(row.checked), row.received])).toEqual([["Dal", true, 0], ["Rice", false, 30]]);
    expect(plan.items).toEqual([{ stockItemId: "rice", receivedQtyBaseUnit: 30 }]);
    expect(plan.itemFor("rice")).toEqual({ stockItemId: "rice", receivedQtyBaseUnit: 30 });
  });
});

describe("distribution: sent so far", () => {
  it("totals each item over the kitchens: to send, sent (on the way or received) and not sent yet", () => {
    const rice = { _id: "rice", name: "Rice", unitId: { symbol: "kg" } };
    const dal = { _id: "dal", name: "Dal", unitId: { symbol: "kg" } };
    const o = { contributions: [
      share([{ stockItemId: rice, qtyBaseUnit: 24, dispatchedAt: "x" }, { stockItemId: dal, qtyBaseUnit: 4, rejectedAt: "x" }]),
      share([{ stockItemId: rice, qtyBaseUnit: 16 }, { stockItemId: dal, qtyBaseUnit: 2, deliveredAt: "x" }]),
    ] };
    expect(dispatchSummary(o)).toEqual([
      { productId: "dal", item: "Dal", unit: "kg", total: 2, sent: 2, left: 0 },
      { productId: "rice", item: "Rice", unit: "kg", total: 40, sent: 24, left: 16 },
    ]);
  });
});

describe("tab dots", () => {
  it("light up when an order waits on the admin: needs approval, to buy or bought, yet to receive, to send or a problem", () => {
    expect(needsAction([order("open")], "planning", now)).toBe(false);
    expect(needsAction([order("open"), order("closed")], "planning", now)).toBe(true);
    expect(needsAction([order("approved")], "orders", now)).toBe(true);
    expect(needsAction([order("ordered")], "orders", now)).toBe(true);
    expect(needsAction([order("ordered", [share([line(sent)])])], "distribution", now)).toBe(false);
    expect(needsAction([order("ordered", undefined, { pricesApprovedAt: "x" })], "distribution", now)).toBe(true);
    expect(needsAction([order("cancelled")], "distribution", now)).toBe(false);
    expect(needsAction([], "orders", now)).toBe(false);
  });
});

describe("WhatsApp notify", () => {
  const admin = (action, extra = {}) => ({ action, actorRole: "admin", actorId: { name: "Dev Super Admin" }, ...extra });
  it("offers status changes, not small saves or kitchen entries", () => {
    expect(notifyWorthy(admin("approved"))).toBe(true);
    expect(notifyWorthy(admin("dispatched"))).toBe(true);
    expect(notifyWorthy(admin("purchase_updated", { note: "Prices approved" }))).toBe(true);
    expect(notifyWorthy(admin("purchase_updated", { note: "Prices updated" }))).toBe(false);
    expect(notifyWorthy(admin("purchase_updated", { note: "Per-item suppliers updated" }))).toBe(false);
    expect(notifyWorthy({ action: "joined", actorRole: "kitchen" })).toBe(false);
  });
  it("opens WhatsApp with the message filled in", () => {
    expect(whatsappShareUrl("a b")).toBe("https://wa.me/?text=a%20b");
  });
});

describe("WhatsApp updates", () => {
  const rice = { _id: "rice", name: "Rice", unitId: { symbol: "kg" } };
  const approved = { at: "2026-11-21T05:00:00Z", action: "approved", actorRole: "admin", actorId: { name: "Dev Super Admin" }, godownId: { _id: "kA", name: "Junior" }, items: [{ stockItemId: rice }] };
  it("keeps pending updates per order until they are sent, each once", () => {
    // The tests run without a browser: a small stand-in for localStorage.
    const store = new Map();
    globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), clear: () => store.clear() };
    localStorage.clear();
    addPendingUpdates("o1", [approved]);
    addPendingUpdates("o1", [approved, { ...approved, at: "2026-11-21T06:00:00Z" }]);
    expect(pendingUpdates("o1")).toHaveLength(2);
    expect(dropPendingUpdates("o1", [eventKey(approved)])).toHaveLength(1);
    dropPendingUpdates("o1", pendingUpdates("o1").map(eventKey));
    expect(pendingUpdates("o1")).toEqual([]);
    expect(localStorage.getItem("mkm.whatsapp.pending")).toBe("{}");
  });
});

describe("WhatsApp update choices", () => {
  it("say what each update tells the group", () => {
    expect(updateHint({ action: "approved", godownId: null })).toBe("Tells the group the whole order is approved and ordering is closed.");
    expect(updateHint({ action: "approved", godownId: "k" })).toBe("Tells the group whose items were approved.");
    expect(updateHint({ action: "dispatched" })).toBe("Tells the group these items are on their way to the kitchen.");
    expect(updateHint({ action: "quantity_changed", note: "The supplier sent less" })).toBe("Tells the group a kitchen gets less, and why.");
    expect(updateHint({ action: "purchase_updated", note: "Checked what arrived: all came" })).toBe("Tells the group what arrived from the suppliers.");
  });
});

describe("Notify card purpose", () => {
  it("says in a few words what the message is for", () => {
    expect(updatePurpose({ action: "approved", godownId: null })).toBe("Whole order approved");
    expect(updatePurpose({ action: "dispatched", godownId: "k" })).toBe("Items sent to a kitchen");
    expect(updatePurpose({ action: "purchase_updated", note: "Checked what arrived: 1 item came short" })).toBe("Items came short");
  });
});

describe("Notify card words for To buy removals and Planning rejections (2026-11-24)", () => {
  it("names them for what they are", () => {
    expect(updatePurpose({ action: "rejected", fromStatus: "approved" })).toBe("Kitchen taken off the order");
    expect(updatePurpose({ action: "rejected" })).toBe("Not approved for a kitchen");
    expect(updatePurpose({ action: "status_changed", toStatus: "cancelled", fromStatus: "closed" })).toBe("Order rejected");
    expect(updatePurpose({ action: "status_changed", toStatus: "cancelled", fromStatus: "approved" })).toBe("Order cancelled");
    expect(updateHint({ action: "rejected", fromStatus: "approved" })).toBe("Tells the group a kitchen was taken off the order, and why.");
  });
});
