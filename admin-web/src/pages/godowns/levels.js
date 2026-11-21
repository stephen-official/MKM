// Pure helpers behind Stock › Levels: what each stock row's status is, the filter chips, the tiles, and stock value.
import { DEFAULT_EXPIRY_WINDOW, shelfUsedPercent } from "./expiring.js";
import { expiryKey, stockHealth } from "../store/storeStock.js";

const idOf = (ref) => String(ref?._id || ref || "");
const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export const FILTERS = Object.freeze(["all", "low", "out", "expiring", "expired", "archived"]);
export const isFilter = (value) => FILTERS.includes(value);
// The status words in the heading (Anand's admin look, 2026-11-19): the number boxes above them were dropped as repeats.
// Each word's hint is what the filter really checks (matchesFilter here, store/storeStock.js stockHealth).
export const STATUS_WORDS = Object.freeze([
  { value: "all", label: "All", tone: "blue", hint: "Every product in stock records, except archived ones." },
  { value: "low", label: "Low", tone: "amber", hint: "Some stock left, but at or below its low-stock level. Time to order more." },
  { value: "out", label: "Out", tone: "red", hint: "Nothing left: the stock is at zero." },
  { value: "expiring", label: "Expiring", tone: "amber", hint: "A batch expires within the next 7 days. Kitchens see it as “use first”." },
  { value: "expired", label: "Expired", tone: "red", hint: "A batch is past its expiry date. Check with the kitchen whether it was used or thrown away." },
  { value: "archived", label: "Archived", tone: "grey", hint: "Products taken out of daily use. Kitchens no longer see them; past records keep them." }
]);

// The colour of each rowStatus in the tables, the same tones as the status words in the heading (StockWord in LevelParts.jsx).
export const STATUS_TONE = Object.freeze({ archived: "grey", expired: "red", out: "red", low: "amber", expiring: "amber", ok: "green" });

/**
 * The one status a row shows, worst first: archived, expired, out, low, expiring ("use first"), else ok.
 * `days` is the whole days left on the row's soonest-expiring batch (undefined when none has an expiry date).
 */
export const rowStatus = (row, days, window = DEFAULT_EXPIRY_WINDOW) => {
  if (row?.stockItemId?.archived) return "archived";
  if (days !== undefined && days < 0) return "expired";
  const health = stockHealth(row);
  if (health === "out") return "out";
  if (health === "low") return "low";
  if (days !== undefined && days <= window) return "expiring";
  return "ok";
};

/** A row matches a chip. Expired and expiring look at the batch dates even when another status is shown first. */
export const matchesFilter = (row, filter, days, window = DEFAULT_EXPIRY_WINDOW) => {
  if (filter === "all") return !row?.stockItemId?.archived;
  if (filter === "archived") return Boolean(row?.stockItemId?.archived);
  if (row?.stockItemId?.archived) return false;
  if (filter === "expired") return days !== undefined && days < 0;
  if (filter === "expiring") return days !== undefined && days >= 0 && days <= window;
  return stockHealth(row) === filter;
};

// What the search box looks in: the product, its category and the kitchen (Anand, 2026-11-20: kitchen names too).
const searchTexts = (row) => [row.stockItemId?.name, row.stockItemId?.stockGroupId?.name || "General", row.godownId?.name];

/** Rows after the search box and the chosen chip, A to Z by product (then kitchen). */
export const visibleLevels = (rows = [], { query = "", filter = "all", expiry = new Map() } = {}) => {
  const needle = query.trim().toLowerCase();
  return rows
    .filter((row) => matchesFilter(row, filter, expiry.get(expiryKey(row))))
    .filter((row) => !needle || searchTexts(row).some((text) => String(text || "").toLowerCase().includes(needle)))
    .sort((a, b) => String(a.stockItemId?.name || "").localeCompare(String(b.stockItemId?.name || ""))
      || String(a.godownId?.name || "").localeCompare(String(b.godownId?.name || "")));
};

/** Numbers on the chips and tiles, over every row (not narrowed by the search box). */
export const levelCounts = (rows = [], expiry = new Map()) => {
  const counts = { all: 0, low: 0, out: 0, expiring: 0, expired: 0, archived: 0 };
  rows.forEach((row) => {
    const days = expiry.get(expiryKey(row));
    if (row?.stockItemId?.archived) { counts.archived += 1; return; }
    counts.all += 1;
    FILTERS.slice(1, 5).forEach((filter) => { if (matchesFilter(row, filter, days)) counts[filter] += 1; });
  });
  return counts;
};

/** Money still sitting in batches with stock left, per kitchen and product, plus the total. Unpriced batches add nothing and are counted. */
export const stockValue = (batches = []) => {
  const byRow = new Map();
  let total = 0;
  let unpriced = 0;
  batches.forEach((batch) => {
    const remaining = number(batch?.remainingQtyBaseUnit);
    if (remaining <= 0) return;
    if (batch.unitPrice === null || batch.unitPrice === undefined) { unpriced += 1; return; }
    const value = remaining * number(batch.unitPrice);
    const key = `${idOf(batch.godownId)}:${idOf(batch.stockItemId)}`;
    byRow.set(key, (byRow.get(key) || 0) + value);
    total += value;
  });
  return { byRow, total: Math.round(total * 100) / 100, unpriced };
};

/** Batches of one kitchen's product that still hold stock, soonest expiry first, undated last. */
export const batchesFor = (batches = [], row) => batches
  .filter((batch) => number(batch.remainingQtyBaseUnit) > 0 && expiryKey({ godownId: batch.godownId, stockItemId: batch.stockItemId }) === expiryKey(row))
  .sort((a, b) => (a.expiryDate ? new Date(a.expiryDate).getTime() : Infinity) - (b.expiryDate ? new Date(b.expiryDate).getTime() : Infinity)
    || new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime());

/** Kitchens as columns: the central store first, then A to Z. */
export const pivotKitchens = (godowns = []) => [...godowns].sort((a, b) =>
  Number(Boolean(b.isCentralStore)) - Number(Boolean(a.isCentralStore)) || String(a.name || "").localeCompare(String(b.name || "")));

/**
 * The "All kitchens" side-by-side shape: one row per product, a cell per kitchen that holds it, and the combined amount.
 * A product is listed when any kitchen's row matches the chip and the search; its cells then show every kitchen's
 * stock, so the badges say which kitchen is low or out.
 * Returns [{ id, name, group, product, cells: Map(godownId → stock row), total }], A to Z.
 */
export const pivotLevels = (rows = [], { query = "", filter = "all", expiry = new Map() } = {}) => {
  const shown = new Set(visibleLevels(rows, { query, filter, expiry }).map((row) => idOf(row.stockItemId)));
  const products = new Map();
  rows.forEach((row) => {
    const id = idOf(row.stockItemId);
    if (!shown.has(id)) return;
    if (!products.has(id)) {
      products.set(id, { id, name: row.stockItemId?.name || "Unknown item", group: row.stockItemId?.stockGroupId?.name || "General", product: row.stockItemId, cells: new Map(), total: 0 });
    }
    const entry = products.get(id);
    entry.cells.set(idOf(row.godownId), row);
    entry.total += number(row.qtyBaseUnit);
  });
  return [...products.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/** Per kitchen and product, the batch with the most shelf life used up (among batches with stock and an expiry date): Map key → { percent, batch }. */
export const mostUsedShelf = (batches = [], todayKey) => {
  const best = new Map();
  batches.forEach((batch) => {
    if (number(batch?.remainingQtyBaseUnit) <= 0) return;
    const percent = shelfUsedPercent(batch, todayKey);
    if (percent === null) return;
    const key = `${idOf(batch.godownId)}:${idOf(batch.stockItemId)}`;
    if (!best.has(key) || percent > best.get(key).percent) best.set(key, { percent, batch });
  });
  return best;
};


// Worst first, for one product across kitchens (archived is the product's own state, so it is not in this order).
const WORST_FIRST = ["expired", "out", "low", "expiring", "ok"];

/**
 * One product under "All kitchens" (a pivotLevels entry): its worst status over the kitchens that hold it, how many kitchens
 * have that status, and the soonest "use first" days among them (undefined when no batch has an expiry date).
 */
export const productSummary = (entry, expiry = new Map()) => {
  const cells = [...(entry?.cells?.values() || [])];
  const days = cells.map((cell) => expiry.get(expiryKey(cell))).filter((value) => value !== undefined);
  const soonest = days.length ? Math.min(...days) : undefined;
  if (entry?.product?.archived) return { status: "archived", kitchens: cells.length, days: soonest };
  const statuses = cells.map((cell) => rowStatus(cell, expiry.get(expiryKey(cell))));
  const status = WORST_FIRST.find((key) => statuses.includes(key)) || "ok";
  return { status, kitchens: statuses.filter((key) => key === status).length, days: soonest };
};

/**
 * From one kitchen's product ledger (GET /product-ledger/:id, oldest first): the latest delivery in (received or transferred
 * in) and the latest use, each { date, qty, transfer? }; null when there is none.
 */
export const lastMoves = (ledger = []) => {
  let received = null;
  let used = null;
  ledger.forEach((line) => {
    if (line.type === "RECEIVED" || line.type === "TRANSFER_IN") received = { date: line.date, qty: number(line.qtyIn), transfer: line.type === "TRANSFER_IN" };
    if (line.type === "CONSUMPTION") used = { date: line.date, qty: number(line.qtyOut) };
  });
  return { received, used };
};

const SUGGESTION_LIMIT = 6;
const topNames = (counts, limit = SUGGESTION_LIMIT) => [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([name]) => name);
const tally = (names) => names.reduce((counts, name) => (name ? counts.set(name, (counts.get(name) || 0) + 1) : counts), new Map());

/**
 * What shows under the search box. Empty box: kitchens (when more than one is shown), the biggest categories, and products that
 * need attention (low, out or expired somewhere). Typing: kitchens, categories and products whose name contains the text.
 * Archived products are left out. Returns [{ key, label, values: [text] }] with empty groups dropped, at most six values each.
 */
export const searchSuggestions = (rows = [], { query = "", expiry = new Map(), kitchens = true } = {}) => {
  const live = rows.filter((row) => !row?.stockItemId?.archived);
  const needle = query.trim().toLowerCase();
  const kitchenNames = tally(kitchens ? live.map((row) => row.godownId?.name) : []);
  const products = new Map(live.map((row) => [idOf(row.stockItemId), row]));
  const categories = tally([...products.values()].map((row) => row.stockItemId?.stockGroupId?.name || "General"));
  let groups;
  if (!needle) {
    const attention = new Set(live.filter((row) => ["expired", "out", "low"].includes(rowStatus(row, expiry.get(expiryKey(row))))).map((row) => row.stockItemId?.name));
    groups = [
      { key: "kitchens", label: "Kitchens", values: [...kitchenNames.keys()].sort((a, b) => a.localeCompare(b)) },
      { key: "categories", label: "Categories", values: topNames(categories) },
      { key: "attention", label: "Needs attention", values: [...attention].filter(Boolean).sort((a, b) => a.localeCompare(b)) },
    ];
  } else {
    const matching = (names) => names.filter((name) => name.toLowerCase().includes(needle)).sort((a, b) => a.localeCompare(b));
    groups = [
      { key: "kitchens", label: "Kitchens", values: matching([...kitchenNames.keys()]) },
      { key: "categories", label: "Categories", values: matching([...categories.keys()]) },
      { key: "products", label: "Products", values: matching([...new Set([...products.values()].map((row) => row.stockItemId?.name).filter(Boolean))]) },
    ];
  }
  return groups.map((group) => ({ ...group, values: group.values.slice(0, SUGGESTION_LIMIT) })).filter((group) => group.values.length);
};

/** Date filters (Filters popup): Indian business-day keys "YYYY-MM-DD"; any of them may be "". */
export const EMPTY_DATES = Object.freeze({ receivedFrom: "", receivedTo: "", expiryFrom: "", expiryTo: "" });
export const datesActive = (dates = EMPTY_DATES) => Number(Boolean(dates.receivedFrom || dates.receivedTo)) + Number(Boolean(dates.expiryFrom || dates.expiryTo));
const inRange = (day, from, to) => Boolean(day) && (!from || day >= from) && (!to || day <= to);

/**
 * Rows with a batch (still holding stock) received between receivedFrom and receivedTo, and one expiring between expiryFrom and
 * expiryTo (each end optional, both inclusive). With no dates set every row stays; a row without batches drops out once a range
 * is set. `dayOf(iso)` turns a date into its business-day key.
 */
export const filterByDates = (rows = [], batches = [], dates = EMPTY_DATES, dayOf = (iso) => String(iso).slice(0, 10)) => {
  const receivedSet = Boolean(dates.receivedFrom || dates.receivedTo);
  const expirySet = Boolean(dates.expiryFrom || dates.expiryTo);
  if (!receivedSet && !expirySet) return rows;
  const byRow = new Map();
  batches.forEach((batch) => {
    if (number(batch?.remainingQtyBaseUnit) <= 0) return;
    const key = `${idOf(batch.godownId)}:${idOf(batch.stockItemId)}`;
    if (!byRow.has(key)) byRow.set(key, []);
    byRow.get(key).push({ received: batch.receivedAt ? dayOf(batch.receivedAt) : "", expiry: batch.expiryDate ? dayOf(batch.expiryDate) : "" });
  });
  return rows.filter((row) => {
    const days = byRow.get(expiryKey(row)) || [];
    return (!receivedSet || days.some((day) => inRange(day.received, dates.receivedFrom, dates.receivedTo)))
      && (!expirySet || days.some((day) => inRange(day.expiry, dates.expiryFrom, dates.expiryTo)));
  });
};
