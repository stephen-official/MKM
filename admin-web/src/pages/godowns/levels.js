// Pure helpers behind Stock › Levels: what each stock row's status is, the filter chips, the tiles, and stock value.
import { DEFAULT_EXPIRY_WINDOW, shelfUsedPercent } from "./expiring.js";
import { expiryKey, stockHealth } from "../store/storeStock.js";

const idOf = (ref) => String(ref?._id || ref || "");
const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export const FILTERS = Object.freeze(["all", "low", "out", "expiring", "expired", "archived"]);
export const isFilter = (value) => FILTERS.includes(value);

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

/** Rows after the search box and the chosen chip, A to Z by product (then kitchen). */
export const visibleLevels = (rows = [], { query = "", filter = "all", expiry = new Map() } = {}) => {
  const needle = query.trim().toLowerCase();
  return rows
    .filter((row) => matchesFilter(row, filter, expiry.get(expiryKey(row))))
    .filter((row) => !needle
      || String(row.stockItemId?.name || "").toLowerCase().includes(needle)
      || String(row.stockItemId?.stockGroupId?.name || "").toLowerCase().includes(needle))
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

/** The alert strip's items from the chip counts: worst first, zero counts left out, each linking to the filtered Levels view. */
export const alertItems = (counts) => [
  ["out", "out of stock"], ["expired", "expired"], ["low", "running low"], ["expiring", "expiring soon"]
].map(([key, label]) => ({ key, label, count: Number(counts?.[key] || 0), to: `/stock/levels?filter=${key}` })).filter((item) => item.count > 0);
