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
    { value: "all", label: "All", tone: "blue", hint: "Every order on Planning: still being gathered, waiting for your approval, or rejected (those last)." },
    { value: "open", label: "Open to join", tone: "green", hint: "Kitchens can still add their items until the order closes." },
    { value: "closed", label: "Needs approval", tone: "amber", hint: "Ordering has closed. Check the items and approve the order (or cancel it)." },
    // Orders turned down before approval stay on Planning (Anand, 2026-11-24); cancelled after approval stay on Distribution.
    { value: "rejected", label: "Rejected", tone: "red", hint: "Orders rejected before approval. The card shows the reason you gave." },
  ],
  orders: [
    { value: "toBuy", label: "To buy", tone: "amber", hint: "Approved orders. Choose a supplier for each item, download each supplier's sheet, and mark the order as purchased." },
    { value: "bought", label: "Bought", tone: "green", hint: "The suppliers have the order. Check the prices and approve them; the order then moves to Distribution to be sent." },
  ],
  distribution: [
    { value: "toReceive", label: "Yet to receive", tone: "amber", hint: "Prices approved; check what arrived from the suppliers. Mark everything received, or enter what came and split short items between the kitchens." },
    { value: "toSend", label: "To send", tone: "amber", hint: "What arrived is checked; some kitchens' items still have to be sent out." },
    { value: "onTheWay", label: "On the way", tone: "blue", hint: "Sent to the kitchens, waiting for them to receive it." },
    { value: "delivered", label: "Delivered", tone: "green", hint: "Every kitchen has received its items." },
    // Delivered before Problem (Anand, 2026-11-21).
    { value: "problem", label: "Problem", tone: "red", hint: "A kitchen reported a problem with its delivery. Settle it under Issues › Delivery problems." },
    { value: "cancelled", label: "Cancelled", tone: "grey", hint: "Orders called off after approval. The card shows the reason when one was given. Orders rejected before approval are under Planning › Rejected." },
    { value: "all", label: "All", tone: "blue", hint: "Every order here: yet to receive, to send, on the way, with a problem, delivered or cancelled." },
  ],
});
/** The word a tab opens on: the one with work waiting. */
export const DEFAULT_WORD = Object.freeze({ planning: "all", orders: "toBuy", distribution: "toReceive" });

/** One name for an order on every tab and popup: its own title, else "Order for <needed-by day>". */
export const orderName = (order) => order?.title || orderTitle(order);

/** Bought, prices not yet approved, and nothing sent to or received by any kitchen (a completed order is past this). */
export const isBought = (order) => order?.status === "ordered" && !order.completedAt && !order.pricesApprovedAt
  && (order.contributions || []).every((share) => !share.dispatchedAt && !share.deliveredAt
    && (share.items || []).every((line) => line.rejectedAt || !(line.dispatchedAt || line.deliveredAt)));

/** Prices approved, what arrived not checked yet, nothing sent (Distribution › Yet to receive, 2026-11-21). */
export const awaitsArrival = (order) => order?.status === "ordered" && !order.completedAt && Boolean(order.pricesApprovedAt) && !order.arrivalCheckedAt
  && (order.contributions || []).every((share) => !share.dispatchedAt && !share.deliveredAt
    && (share.items || []).every((line) => line.rejectedAt || !(line.dispatchedAt || line.deliveredAt)));

/** Cancelled while still open or waiting for approval, i.e. rejected in Planning (cancelledFrom comes from the API). */
export const isRejectedInPlanning = (order) => order?.status === "cancelled" && ["open", "closed"].includes(order?.cancelledFrom);

export const purchasingTab = (order) => {
  if (order?.status === "open" || order?.status === "closed" || isRejectedInPlanning(order)) return "planning";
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
    case "cancelled": return isRejectedInPlanning(order) ? "rejected" : "cancelled";
    default: {
      if (isBought(order)) return "bought";
      if (awaitsArrival(order)) return "toReceive";
      if (viewOf(order, now) === "delivered" || order?.completedAt) return "delivered";
      const stage = orderStage(order);
      if (stage === "Problem to settle") return "problem";
      return SENDING.has(stage) ? "toSend" : "onTheWay";
    }
  }
};

/** Needed-by has passed and the goods have not even been sent. */
export const isLate = (order, now = new Date()) => Boolean(order?.neededBy) && new Date(order.neededBy).getTime() < now.getTime()
  && ["open", "closed", "toBuy", "bought", "toReceive", "toSend"].includes(purchasingWord(order, now));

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
  // Rejected orders last, the most recently rejected first.
  const [ra, rb] = [purchasingWord(a, now) === "rejected", purchasingWord(b, now) === "rejected"];
  if (ra !== rb) return ra ? 1 : -1;
  if (ra) return timeOf(b?.updatedAt) - timeOf(a?.updatedAt) || 0;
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
  if (word === "rejected") return { text: order?.cancellationReason ? `Rejected: ${order.cancellationReason}` : "Rejected", act: false };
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

/**
 * Prices typed into the Bought export (Anand, 2026-11-20): reads the sheet's Item and Price columns only (everything else is
 * ignored) and matches items by name, which is unique in Master data. Prices are per base unit, like the export. A blank price
 * is skipped. `matrix` is the sheet as rows of cells; `current` is { productId: price | "" }.
 * Returns { changes: [{ productId, item, unit, before, price }], unchanged, problems: ["Line 7: …"] }.
 */
export const readPriceSheet = (matrix = [], order, current = {}) => {
  const clean = (cell) => String(cell ?? "").trim();
  const headerAt = matrix.findIndex((row) => row.some((cell) => clean(cell).toLowerCase() === "item") && row.some((cell) => clean(cell).toLowerCase().startsWith("price")));
  if (headerAt < 0) return { changes: [], unchanged: 0, problems: ["This is not a purchase order export with a Price column. Export the order as Excel, type the prices, and choose that file."] };
  const header = matrix[headerAt].map((cell) => clean(cell).toLowerCase());
  const itemCol = header.indexOf("item");
  const priceCol = header.findIndex((cell) => cell.startsWith("price"));
  const items = new Map(orderExportRows(order, {}, [], { baseUnits: true }).map((row) => [row.item.trim().toLowerCase(), row]));
  const seen = new Map();
  const changes = [];
  const problems = [];
  let unchanged = 0;
  matrix.slice(headerAt + 1).forEach((cells, index) => {
    const line = headerAt + index + 2;
    const name = clean(cells[itemCol]);
    const raw = cells[priceCol];
    if (!name || clean(raw) === "") return;
    const row = items.get(name.toLowerCase());
    if (!row) { problems.push(`Line ${line}: ${name} is not on this order, so it was skipped.`); return; }
    const price = typeof raw === "number" ? raw : Number(clean(raw).replace(/[₹,\s]/g, ""));
    if (!Number.isFinite(price) || price <= 0) { problems.push(`Line ${line}: ${name}: “${clean(raw)}” is not a price above 0.`); return; }
    const rounded = Math.round(price * 100) / 100;
    if (seen.has(row.productId)) {
      if (seen.get(row.productId) !== rounded) problems.push(`Line ${line}: ${name} appears more than once with different prices; the first is used.`);
      return;
    }
    seen.set(row.productId, rounded);
    if (Number(current[row.productId]) === rounded) { unchanged += 1; return; }
    changes.push({ productId: row.productId, item: row.item, unit: row.unit, before: current[row.productId] === "" ? null : Number(current[row.productId]) || null, price: rounded });
  });
  return { changes, unchanged, problems };
};

// ---- Distribution › Yet to receive (Anand, 2026-11-21): what arrived, and how a short item is split between the kitchens. ----

/** kg and litres split to 0.1; everything else (pieces, packets, grams…) in whole units. */
const STEP_UNITS = /^(kg|l|ltr|litre|liter|litres|liters)$/i;
const unitStep = (unit) => (STEP_UNITS.test(String(unit || "").trim()) ? 0.1 : 1);
const tidy = (value) => Math.round(value * 1000) / 1000;

/**
 * Each item still wanted, in its base unit, with every kitchen line that asked for it:
 * [{ productId, item, unit, ordered, lines: [{ key, godownId, kitchen, asked, packSize, packName }] }], items A to Z.
 */
export const arrivalItems = (order) => {
  const items = new Map();
  (order?.contributions || []).forEach((share) => (share.items || []).forEach((line) => {
    if (line.rejectedAt) return;
    const productId = refId(line.stockItemId);
    const entry = items.get(productId) || { productId, item: line.stockItemId?.name || "Item", unit: line.stockItemId?.unitId?.symbol || "", ordered: 0, lines: [] };
    entry.ordered = tidy(entry.ordered + (Number(line.qtyBaseUnit) || 0));
    entry.lines.push({
      key: `${refId(share.godownId)}:${line.packId ? refId(line.packId) : "base"}`, godownId: refId(share.godownId), packId: line.packId ? refId(line.packId) : null,
      kitchen: share.godownId?.name || "Kitchen", asked: Number(line.qtyBaseUnit) || 0, packSize: line.packId ? Number(line.packSize) || null : null, packName: line.packName || "",
    });
    items.set(productId, entry);
  }));
  return [...items.values()].sort((a, b) => a.item.localeCompare(b.item));
};

/**
 * The suggested split when less arrived than was ordered: each kitchen line in proportion to what it asked for, rounded down to
 * whole packs (bag lines) or to 0.1 kg / litre (else whole units); what rounding leaves is then handed out a step at a time,
 * the kitchen that asked for most first, never above what a line asked for. { lineKey: amount in base units }.
 */
export const splitSuggestion = (lines = [], received = 0, unit = "") => {
  const total = lines.reduce((sum, line) => sum + line.asked, 0);
  const got = Math.max(0, Math.min(Number(received) || 0, total));
  const stepOf = (line) => (line.packSize ? line.packSize : unitStep(unit));
  const out = Object.fromEntries(lines.map((line) => {
    const step = stepOf(line);
    const share = total > 0 ? (got * line.asked) / total : 0;
    return [line.key, tidy(Math.floor(tidy(share / step)) * step)];
  }));
  let left = tidy(got - Object.values(out).reduce((sum, value) => sum + value, 0));
  const byAsked = [...lines].sort((a, b) => b.asked - a.asked);
  for (let moved = true; left > 0.0005 && moved;) {
    moved = false;
    for (const line of byAsked) {
      const step = stepOf(line);
      if (step <= left + 0.0005 && out[line.key] + step <= line.asked + 0.0005) {
        out[line.key] = tidy(out[line.key] + step);
        left = tidy(left - step);
        moved = true;
        if (left <= 0.0005) break;
      }
    }
  }
  return out;
};

/**
 * The arrival check as typed (Distribution › Yet to receive). `edits` = { received: { productId: text }, split: { productId:
 * { lineKey: text } } }; anything not typed starts on what was ordered (received) or the suggestion (split).
 * Returns { rows, items, valid, short }:
 *  rows    [{ ...arrivalItems row, received, short, extra, split: { lineKey: number }, allocated, leftover, problem, checked? }]
 *          (checked rows: already recorded on the order, shown as they were saved)
 *  items   the body for POST /:id/arrival for every item not checked yet ({ stockItemId, receivedQtyBaseUnit, split? })
 *  itemFor(productId) the same for one item (approving it on its own); valid when no open row has a problem.
 */
export const arrivalPlan = (order, edits = {}) => {
  const rows = arrivalItems(order).map((row) => {
    const typed = edits.received?.[row.productId];
    const received = typed === undefined || typed === "" ? (typed === "" ? Number.NaN : row.ordered) : Number(typed);
    const short = Number.isFinite(received) && received < row.ordered - 0.0005;
    const extra = Number.isFinite(received) && received > row.ordered + 0.0005 ? tidy(received - row.ordered) : 0;
    let split = {};
    let allocated = 0;
    let problem = "";
    if (!Number.isFinite(received) || received < 0) problem = "Enter what arrived (0 or more).";
    else if (short) {
      const suggested = splitSuggestion(row.lines, received, row.unit);
      split = Object.fromEntries(row.lines.map((line) => {
        const text = edits.split?.[row.productId]?.[line.key];
        return [line.key, text === undefined ? suggested[line.key] : text === "" ? Number.NaN : Number(text)];
      }));
      allocated = tidy(Object.values(split).reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0));
      const bad = row.lines.find((line) => !Number.isFinite(split[line.key]) || split[line.key] < 0 || split[line.key] > line.asked + 0.0005
        || (line.packSize && Math.abs(split[line.key] / line.packSize - Math.round(split[line.key] / line.packSize)) > 0.0005));
      if (bad) problem = `${bad.kitchen}: between 0 and ${bad.asked} ${row.unit}${bad.packSize ? `, in whole ${bad.packName || "packs"}` : ""}.`;
      else if (allocated > received + 0.0005) problem = `The kitchens get ${allocated} ${row.unit}, more than the ${received} ${row.unit} that arrived.`;
    }
    return { ...row, received, short, extra, split, allocated, leftover: short && !problem ? tidy(received - allocated) : 0, problem };
  });
  const itemOf = (row) => ({
    stockItemId: row.productId, receivedQtyBaseUnit: row.received,
    ...(row.short ? { split: row.lines.map((line) => ({ godownId: line.godownId, packId: line.packId, qtyBaseUnit: row.split[line.key] })) } : {}),
  });
  // Items already checked (each can be approved on its own, 2026-11-21) are shown as recorded and are not sent again.
  const checkedRows = (order?.arrivals || []).map((entry) => {
    const productId = refId(entry.stockItemId);
    const line = (order.contributions || []).flatMap((share) => share.items || []).find((l) => refId(l.stockItemId) === productId);
    return {
      productId, item: line?.stockItemId?.name || "Item", unit: line?.stockItemId?.unitId?.symbol || "", ordered: Number(entry.orderedQtyBaseUnit),
      received: Number(entry.receivedQtyBaseUnit), checked: true, short: Number(entry.receivedQtyBaseUnit) < Number(entry.orderedQtyBaseUnit) - 0.0005,
      extra: Math.max(0, tidy(Number(entry.receivedQtyBaseUnit) - Number(entry.orderedQtyBaseUnit))), lines: [], split: {}, allocated: 0, leftover: 0, problem: "",
    };
  });
  const done = new Set(checkedRows.map((row) => row.productId));
  const open = rows.filter((row) => !done.has(row.productId));
  return {
    rows: [...open, ...checkedRows].sort((a, b) => a.item.localeCompare(b.item)),
    items: open.map(itemOf),
    itemFor: (productId) => itemOf(open.find((row) => row.productId === productId)),
    valid: open.length > 0 && open.every((row) => !row.problem),
    short: open.filter((row) => row.short),
  };
};

// ---- Distribution after the check (Anand, 2026-11-21): each kitchen first, then a consolidated "Sent so far". ----

/**
 * Every item on the order in its base unit, totalled over the kitchens: what is to be sent (lines still wanted), what has been
 * sent (on the way or received) and what is not sent yet. [{ productId, item, unit, total, sent, left }], items A to Z.
 */
export const dispatchSummary = (order) => {
  const items = new Map();
  (order?.contributions || []).forEach((share) => (share.items || []).forEach((line) => {
    if (line.rejectedAt) return;
    const productId = refId(line.stockItemId);
    const entry = items.get(productId) || { productId, item: line.stockItemId?.name || "Item", unit: line.stockItemId?.unitId?.symbol || "", total: 0, sent: 0 };
    const amount = Number(line.qtyBaseUnit) || 0;
    entry.total = tidy(entry.total + amount);
    if (line.dispatchedAt || share.dispatchedAt || line.deliveredAt || share.deliveredAt) entry.sent = tidy(entry.sent + amount);
    items.set(productId, entry);
  }));
  return [...items.values()].map((entry) => ({ ...entry, left: tidy(entry.total - entry.sent) })).sort((a, b) => a.item.localeCompare(b.item));
};

// ---- Red dot on the Planning, Purchasing and Distribution tabs (Anand, 2026-11-21): something there waits on the admin. ----

/** The status words that mean "your move" on each tab. Open orders wait on kitchens; on the way, delivered and cancelled on nobody. */
export const ACTION_WORDS = Object.freeze({ planning: ["closed"], orders: ["toBuy", "bought"], distribution: ["toReceive", "toSend", "problem"] });

/** True when any order on that tab is under one of its action words. */
export const needsAction = (orders = [], tab, now = new Date()) => tabOrders(orders, tab).some((order) => ACTION_WORDS[tab].includes(purchasingWord(order, now)));

/** The address the tab dots read, and the event the Purchasing page sends after each change so the dots follow at once. */
export const ACTION_SOURCE = "/procurement/collaborative-purchase-orders?limit=100&view=summary";
export const ACTIONS_CHANGED = "mkm:workspace-counts";

// ---- WhatsApp Notify after an admin's status change (Anand, 2026-11-21): a ready-made message for the admin group. ----

/** History entries worth telling the group about. Small saves (a supplier, a price, a delivery date) are left out. */
const NOTIFY_ACTIONS = new Set(["raised", "approved", "rejected", "quantity_changed", "items_changed", "closing_time_changed", "status_changed", "dispatched", "completed", "lines_closed", "problem_settled"]);
export const notifyWorthy = (event) => event?.actorRole === "admin" && (NOTIFY_ACTIONS.has(event.action)
  || (event.action === "purchase_updated" && /^(Prices approved|Checked what arrived)/.test(event.note || "")));

/** WhatsApp with the message filled in; the admin picks the group (a group cannot be chosen from a link). */
export const whatsappShareUrl = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;

// ---- WhatsApp updates from the page and the order popup (Anand, 2026-11-21). ----

/** The status word an order is under, in words ("To buy"), whatever its tab. */
export const statusLabel = (order, now = new Date()) => PURCHASING_WORDS[purchasingTab(order)].find((word) => word.value === purchasingWord(order, now))?.label || "";

/** One update's identity, so it is kept (and dropped once sent) exactly once. */
export const eventKey = (event) => [event?.at, event?.action, refId(event?.godownId), (event?.items || []).map((item) => refId(item.stockItemId)).join("+")].join("|");

// Updates waiting to be shared, per order, kept on this computer until sent or cleared (localStorage; it may be unavailable).
const PENDING_KEY = "mkm.whatsapp.pending";
const readAll = () => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || "{}") || {}; } catch { return {}; } };
const writeAll = (all) => { try { localStorage.setItem(PENDING_KEY, JSON.stringify(all)); } catch { /* not kept: the page button still works */ } };
export const pendingUpdates = (orderId) => readAll()[String(orderId)] || [];
export const addPendingUpdates = (orderId, events) => {
  const all = readAll();
  const list = all[String(orderId)] || [];
  const known = new Set(list.map(eventKey));
  all[String(orderId)] = [...list, ...events.filter((event) => !known.has(eventKey(event)))];
  writeAll(all);
  return all[String(orderId)];
};
export const dropPendingUpdates = (orderId, keys) => {
  const all = readAll();
  const gone = new Set(keys);
  const left = (all[String(orderId)] || []).filter((event) => !gone.has(eventKey(event)));
  if (left.length) all[String(orderId)] = left; else delete all[String(orderId)];
  writeAll(all);
  return left;
};

/** What ticking an update tells the group (the WhatsApp update popup's explanation under each choice, Anand 2026-11-21). */
export const updateHint = (event) => {
  const note = String(event?.note || "");
  switch (event?.action) {
    case "approved": return event.godownId ? "Tells the group whose items were approved." : "Tells the group the whole order is approved and ordering is closed.";
    case "rejected": return event.fromStatus === "approved" ? "Tells the group a kitchen was taken off the order, and why." : "Tells the group what was turned down for a kitchen, and why.";
    case "quantity_changed": return note ? "Tells the group a kitchen gets less, and why." : "Tells the group a kitchen's amount was changed.";
    case "items_changed": return "Tells the group what changed in a kitchen's list.";
    case "closing_time_changed": return "Tells the group the new closing time for the order.";
    case "status_changed":
      if (event.toStatus === "closed") return "Tells the group ordering is closed; no more items can be added.";
      if (event.toStatus === "ordered") return "Tells the group the order is bought from the suppliers.";
      if (event.toStatus === "cancelled") return ["open", "closed"].includes(event.fromStatus) ? "Tells the group the order was rejected, and why." : "Tells the group the order is cancelled, and why.";
      return "Tells the group where the order stands now.";
    case "dispatched": return "Tells the group these items are on their way to the kitchen.";
    case "completed": return "Tells the group the order is finished, and what did not arrive.";
    case "lines_closed": return "Tells the group what a kitchen will not get, and why.";
    case "problem_settled": return "Tells the group how a delivery problem was settled.";
    case "purchase_updated":
      if (/^Prices approved/.test(note)) return "Tells the group the prices are approved and the order can be received and sent.";
      if (/^Checked what arrived/.test(note)) return "Tells the group what arrived from the suppliers.";
      return "Tells the group about this change.";
    default: return "Tells the group about this change.";
  }
};

/** A Notify card's purpose in a few words (Anand, 2026-11-23), shown underlined next to its time. */
export const updatePurpose = (event) => {
  const note = String(event?.note || "");
  switch (event?.action) {
    case "raised": return "New order for a kitchen";
    case "approved": return event.godownId ? "Approved for a kitchen" : "Whole order approved";
    case "rejected": return event.fromStatus === "approved" ? "Kitchen taken off the order" : "Not approved for a kitchen";
    case "quantity_changed": return note ? "Kitchen gets less" : "Amount changed";
    case "items_changed": return "Kitchen's items changed";
    case "closing_time_changed": return "Closing time moved";
    case "status_changed":
      if (event.toStatus === "closed") return "Ordering closed";
      if (event.toStatus === "ordered") return "Order purchased";
      if (event.toStatus === "cancelled") return ["open", "closed"].includes(event.fromStatus) ? "Order rejected" : "Order cancelled";
      return "Order update";
    case "dispatched": return "Items sent to a kitchen";
    case "completed": return "Order finished";
    case "lines_closed": return "Items not coming";
    case "problem_settled": return "Delivery problem sorted";
    case "purchase_updated":
      if (/^Prices approved/.test(note)) return "Prices approved";
      if (/came short/.test(note)) return "Items came short";
      if (/^Checked what arrived/.test(note)) return "Items came from the supplier";
      return "Order update";
    default: return "Order update";
  }
};
