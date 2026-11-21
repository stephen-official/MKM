// Purchasing (Anand, 2026-11-18): three tabs by the order's next job. Planning = gathering and approval, Purchasing (route slug
// "orders") = approved, then bought from the suppliers until sending to kitchens starts (2026-11-20), Distribution = sending,
// on the way, problems, delivered and cancelled.
// Each order sits on exactly one tab, under one status word. Every word has a hover `hint` (2026-11-20; checked by
// components/statusWords.test.js).
import { orderStage } from "../sharedOrders/sharedOrders.js";
import { viewOf } from "../store/storeOrders.js";
import { orderTitle, timeLeft } from "../planning/planning.js";
import { daysLeft } from "../godowns/expiring.js";
import { BUSINESS_TZ, todayInBusinessTz } from "../../businessTime.js";

export const PURCHASING_WORDS = Object.freeze({
  planning: [
    { value: "all", label: "All", tone: "blue", hint: "Every order still being gathered or waiting for your approval." },
    { value: "open", label: "Open to join", tone: "green", hint: "Kitchens can still add their items until the order closes." },
    { value: "closed", label: "Needs approval", tone: "amber", hint: "Ordering has closed. Check the items and approve the order (or cancel it)." },
  ],
  orders: [
    { value: "toBuy", label: "To buy", tone: "amber", hint: "Approved orders. Choose a supplier for each item, download each supplier's sheet, and mark the order as bought." },
    { value: "bought", label: "Bought", tone: "green", hint: "The suppliers have the order. Check the prices and approve them; the order then moves to Distribution to be sent." },
  ],
  distribution: [
    { value: "toSend", label: "To send", tone: "amber", hint: "Sending has started; some kitchens' items still have to be sent out." },
    { value: "onTheWay", label: "On the way", tone: "blue", hint: "Sent to the kitchens, waiting for them to receive it." },
    { value: "problem", label: "Problem", tone: "red", hint: "A kitchen reported a problem with its delivery. Settle it under Issues › Delivery problems." },
    { value: "delivered", label: "Delivered", tone: "green", hint: "Every kitchen has received its items." },
    { value: "cancelled", label: "Cancelled", tone: "grey", hint: "Orders that were called off. The card shows the reason when one was given." },
    { value: "all", label: "All", tone: "blue", hint: "Every order here: to send, on the way, with a problem, delivered or cancelled." },
  ],
});
/** The word a tab opens on: the one with work waiting. */
export const DEFAULT_WORD = Object.freeze({ planning: "all", orders: "toBuy", distribution: "toSend" });

/** One name for an order on every tab and popup: its own title, else "Order for <needed-by day>". */
export const orderName = (order) => order?.title || orderTitle(order);

/** Bought, prices not yet approved, and nothing sent to or received by any kitchen (a completed order is past this). */
export const isBought = (order) => order?.status === "ordered" && !order.completedAt && !order.pricesApprovedAt
  && (order.contributions || []).every((share) => !share.dispatchedAt && !share.deliveredAt
    && (share.items || []).every((line) => line.rejectedAt || !(line.dispatchedAt || line.deliveredAt)));

export const purchasingTab = (order) => {
  if (order?.status === "open" || order?.status === "closed") return "planning";
  if (order?.status === "approved" || isBought(order)) return "orders";
  return "distribution";
};

const SENDING = new Set(["Needs to be dispatched", "Incomplete dispatch"]);
/** The status word an order falls under on its tab. */
export const purchasingWord = (order, now = new Date()) => {
  switch (order?.status) {
    case "open": return "open";
    case "closed": return "closed";
    case "approved": return "toBuy";
    case "cancelled": return "cancelled";
    default: {
      if (isBought(order)) return "bought";
      if (viewOf(order, now) === "delivered" || order?.completedAt) return "delivered";
      const stage = orderStage(order);
      if (stage === "Problem to settle") return "problem";
      return SENDING.has(stage) ? "toSend" : "onTheWay";
    }
  }
};

/** Needed-by has passed and the goods have not even been sent. */
export const isLate = (order, now = new Date()) => Boolean(order?.neededBy) && new Date(order.neededBy).getTime() < now.getTime()
  && ["open", "closed", "toBuy", "bought", "toSend"].includes(purchasingWord(order, now));

/** One tab's orders, and the count under each of its words ("all" counts the whole tab). */
export const tabOrders = (orders = [], tab) => orders.filter((order) => purchasingTab(order) === tab);
export const wordCounts = (orders = [], tab, now = new Date()) => {
  const counts = { all: 0 };
  PURCHASING_WORDS[tab].forEach((word) => { counts[word.value] = 0; });
  tabOrders(orders, tab).forEach((order) => { counts.all += 1; counts[purchasingWord(order, now)] += 1; });
  return counts;
};
export const ordersUnder = (orders = [], tab, word, now = new Date()) => tabOrders(orders, tab)
  .filter((order) => word === "all" || purchasingWord(order, now) === word);

// ---- Planning cards (Anand, 2026-11-20): a date tile on the left, the kitchens, and what the admin should do. ----

const timeOf = (value) => (value ? new Date(value).getTime() : Number.NaN);
const lastIfMissing = (x, y) => (Number.isNaN(x) || Number.isNaN(y) ? Number.isNaN(x) - Number.isNaN(y) : x - y);

/**
 * Planning, most urgent first (the grid fills left to right, row by row): urgent orders, then late ones, then those waiting for
 * approval before those still open, then the soonest needed-by (no date last), then the soonest to close.
 */
export const planningOrder = (now = new Date()) => (a, b) => {
  const rank = (order) => [order?.emergency ? 0 : 1, isLate(order, now) ? 0 : 1, purchasingWord(order, now) === "closed" ? 0 : 1];
  const [x, y] = [rank(a), rank(b)];
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return lastIfMissing(timeOf(a?.neededBy), timeOf(b?.neededBy)) || lastIfMissing(timeOf(a?.closesAt), timeOf(b?.closesAt));
};

const part = (value, options) => new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TZ, ...options }).format(new Date(value)).toUpperCase();

/** The card's date tile (Anand, 2026-11-20, Planning and Purchasing): the day the order was started, with "Today", "Yesterday" or "3 days ago"; blue. */
export const orderedTile = (order, now = new Date()) => {
  if (!order?.createdAt) return { month: "", day: "–", weekday: "", note: "No date", tone: "grey" };
  const ago = -daysLeft(order.createdAt, todayInBusinessTz(now));
  const note = ago <= 0 ? "Today" : ago === 1 ? "Yesterday" : `${ago} days ago`;
  return { month: part(order.createdAt, { month: "short" }), day: part(order.createdAt, { day: "2-digit" }), weekday: part(order.createdAt, { weekday: "short" }), note, tone: "blue" };
};

/** Each kitchen on the order with how many items it added, most first: { shown: [{ name, items }], more } (at most `limit` shown). */
export const kitchenLines = (order, limit = 3) => {
  const lines = (order?.contributions || []).map((share) => ({ name: share.godownId?.name || "Kitchen", items: (share.items || []).length }))
    .sort((a, b) => b.items - a.items || a.name.localeCompare(b.name));
  return { shown: lines.slice(0, limit), more: Math.max(0, lines.length - limit) };
};

/** What the admin should do about a Planning or Orders card, as the action alone (Anand, 2026-11-20: no "Your turn:"): { text, act }.
    act: it is the admin's move (blue strip); otherwise the kitchens are still adding (grey strip). Text only, no icon. */
export const planningAction = (order, now = new Date()) => {
  const word = purchasingWord(order, now);
  if (word === "toBuy") return { text: "Choose the suppliers and send each one its sheet", act: true };
  if (word === "bought") return { text: "Check the prices and approve them", act: true };
  if (word === "closed") return { text: "Check the items and approve", act: true };
  return { text: `Kitchens are still adding items · ${timeLeft(order?.closesAt, now)}`, act: false };
};

// ---- Planning order popup (Anand, 2026-11-20): one table row per kitchen, with status words, a kitchen filter and a search. ----

/** Status words over the kitchens table. Each has a hover `hint` (checked by components/statusWords.test.js). */
export const KITCHEN_WORDS = Object.freeze([
  { value: "all", label: "All", tone: "blue", hint: "Every kitchen on this order." },
  { value: "waiting", label: "Waiting", tone: "amber", hint: "Kitchens whose items you have not decided on yet. Approve them, reject them, or change their items." },
  { value: "approved", label: "Approved", tone: "green", hint: "Kitchens whose items you approved. They will be bought when the order is placed." },
  { value: "rejected", label: "Rejected", tone: "red", hint: "Kitchens whose remaining items you turned down. They see the reason you gave." },
]);

/** Where one kitchen stands: rejected (its remaining items were turned down), approved, or still waiting for a decision. */
export const kitchenWord = (share) => (share?.rejectedAt ? "rejected" : share?.approvedAt ? "approved" : "waiting");

/**
 * The kitchens a Planning popup shows: under the chosen word, among the ticked kitchens (`kitchens` null = all), and matching the
 * search (a kitchen or any of its item names). Also the count under each word, over the ticked kitchens only.
 */
export const kitchenRows = (order, { word = "all", kitchens = null, query = "" } = {}) => {
  const needle = query.trim().toLowerCase();
  const ticked = (order?.contributions || []).filter((share) => kitchens === null || kitchens.includes(String(share.godownId?._id || share.godownId)));
  const counts = { all: ticked.length, waiting: 0, approved: 0, rejected: 0 };
  ticked.forEach((share) => { counts[kitchenWord(share)] += 1; });
  const rows = ticked
    .filter((share) => word === "all" || kitchenWord(share) === word)
    .filter((share) => !needle || [share.godownId?.name, ...(share.items || []).map((line) => line.stockItemId?.name)].some((text) => String(text || "").toLowerCase().includes(needle)));
  return { rows, counts };
};

// ---- Purchasing popup (Anand, 2026-11-20): a supplier for each item, and one Excel sheet per supplier. ----

const refId = (ref) => String(ref?._id || ref || "");

/**
 * The supplier last saved for each product, over other approved or bought orders, the most recently changed order first
 * (Anand, 2026-11-20: picking a new supplier saves it, so it becomes the last entry for that item): { productId: supplierId }.
 * An item's own supplier counts first, else the order's supplier (older orders).
 */
export const lastSupplierByProduct = (orders = [], exceptId = "") => {
  const last = {};
  [...orders].filter((order) => ["approved", "ordered"].includes(order?.status) && refId(order._id) !== String(exceptId))
    .sort((a, b) => timeOf(b.updatedAt || b.statusChangedAt) - timeOf(a.updatedAt || a.statusChangedAt))
    .forEach((order) => {
      const own = Object.fromEntries((order.supplierByProduct || []).map((entry) => [refId(entry.stockItemId), refId(entry.supplierId)]));
      (order.contributions || []).forEach((share) => (share.items || []).forEach((line) => {
        const productId = refId(line.stockItemId);
        const supplierId = own[productId] || refId(order.supplierId);
        if (supplierId && !last[productId]) last[productId] = supplierId;
      }));
    });
  return last;
};

/** The supplier shown for each product on this order: the one saved on it, else the order's own, else the last one used ("" = none). */
export const startingSuppliers = (order, lastUsed = {}) => {
  const own = Object.fromEntries((order?.supplierByProduct || []).map((entry) => [refId(entry.stockItemId), refId(entry.supplierId)]));
  return Object.fromEntries((order?.combinedItems || []).map((line) => {
    const productId = refId(line.stockItemId);
    return [productId, own[productId] || refId(order.supplierId) || lastUsed[productId] || ""];
  }));
};

/** A moment as its day in India, "2026-11-27"; "" with none. */
export const businessDay = (value) => (value ? todayInBusinessTz(new Date(value)) : "");

/** The day the goods must reach the campus by default: one day before needed-by in India (Anand, 2026-11-20), "2026-11-26"; "" with no date. */
export const defaultDeliverBy = (neededBy) => {
  if (!neededBy) return "";
  const [y, m, d] = todayInBusinessTz(new Date(neededBy)).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};

/** "2026-11-26" → "Thu 26 Nov 2026" (the supplier sheet's Deliver by); "" stays "". */
export const dayLabel = (day) => (day ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" })
  .format(new Date(`${day}T00:00:00Z`)).replace(",", "") : "");

/** What the order popup's Export can hold (Anand, 2026-11-20). Each word has a hover `hint` (components/statusWords.test.js). */
export const ORDER_EXPORT_WORDS = Object.freeze([
  { value: "all", label: "All", tone: "blue", hint: "Every item on the order, totalled over all kitchens, with the supplier chosen for it." },
  { value: "supplier", label: "By Supplier", tone: "green", hint: "The sheet to send one supplier: its items and quantities, where to deliver and by when." },
  { value: "kitchen", label: "By Kitchen", tone: "amber", hint: "One kitchen's items on this order, with the supplier of each." },
]);

/**
 * The rows the order popup's Export makes: { kitchen, item, qty, unit, supplier }, one per item and pack (and per kitchen for
 * "kitchen"), rejected lines left out. "all" totals over every kitchen; "supplier" keeps the items chosen for `supplierId`;
 * "kitchen" keeps `godownId`'s items. `chosen` is { productId: supplierId }. Sorted by item, then unit.
 */
export const orderExportRows = (order, chosen = {}, suppliers = [], { view = "all", supplierId = "", godownId = "", baseUnits = false } = {}) => {
  const nameOf = Object.fromEntries(suppliers.map((supplier) => [refId(supplier._id), supplier.name]));
  const rows = new Map();
  (order?.contributions || []).forEach((share) => {
    if (view === "kitchen" && refId(share.godownId) !== String(godownId)) return;
    (share.items || []).forEach((line) => {
      if (line.rejectedAt) return;
      const productId = refId(line.stockItemId);
      if (view === "supplier" && chosen[productId] !== supplierId) return;
      // baseUnits (prices, Anand 2026-11-20): bags are counted in the base unit, one row per item.
      const asPack = Boolean(line.packId) && !baseUnits;
      const key = asPack ? `${productId}:${refId(line.packId)}` : `${productId}:base`;
      const row = rows.get(key) || {
        key, productId, packId: asPack ? refId(line.packId) : "",
        kitchen: view === "kitchen" ? share.godownId?.name || "Kitchen" : "",
        item: line.stockItemId?.name || "Item", qty: 0,
        unit: asPack ? line.packName || "pack" : line.stockItemId?.unitId?.symbol || "",
        supplier: nameOf[chosen[productId]] || "Not chosen",
      };
      row.qty += Number(asPack ? line.packQuantity : line.qtyBaseUnit) || 0;
      rows.set(key, row);
    });
  });
  return [...rows.values()].sort((a, b) => a.item.localeCompare(b.item) || a.unit.localeCompare(b.unit));
};

// ---- Prices on a bought order (Anand, 2026-11-20): one per item, always per its base unit (kg, litre, piece; never per bag). ----

/**
 * The price each item starts on, per base unit: the one saved on the order, else the product's price per unit in Master data,
 * else "". `products` is the Master data list. { productId: number | "" }.
 */
export const startingPrices = (order, products = []) => {
  const saved = Object.fromEntries((order?.prices || []).map((entry) => [refId(entry.stockItemId), entry.price]));
  const byId = Object.fromEntries(products.map((product) => [refId(product._id), product]));
  return Object.fromEntries(orderExportRows(order, {}, [], { baseUnits: true }).map((row) => {
    const last = Number(byId[row.productId]?.pricePerUnit);
    return [row.productId, saved[row.productId] ?? (last > 0 ? last : "")];
  }));
};

/** The order's total at these prices: each item's quantity in its base unit × its price (rejected lines left out). */
export const priceTotal = (order, prices = {}) => orderExportRows(order, {}, [], { baseUnits: true })
  .reduce((sum, row) => sum + row.qty * (Number(prices[row.productId]) || 0), 0);

/** "₹1,250" or "₹52.50"; "" when there is no price. */
export const rupees = (value) => (Number(value) > 0 ? `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(Number(value)) ? 0 : 2, maximumFractionDigits: 2 })}` : "");
