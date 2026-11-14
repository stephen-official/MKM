// Pure helpers behind Store › Stock: a kitchen-app-style list of what a kitchen (or the central store) holds.
import { DEFAULT_EXPIRY_WINDOW, daysLeft } from "../godowns/expiring.js";
import { todayInBusinessTz } from "../../businessTime.js";

const idOf = (ref) => String(ref?._id || ref || "");
const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** "out" at zero, "low" at or under a set reorder level, otherwise "ok". A level of 0 means "never flag". */
export const stockHealth = (row) => {
  const qty = number(row?.qtyBaseUnit);
  if (qty <= 0) return "out";
  const level = number(row?.thresholdBaseUnit);
  return level > 0 && qty <= level ? "low" : "ok";
};

/** Whole days left on the soonest-expiring batch that still has stock, per kitchen and product: Map "kitchen:product" → days. */
export const soonestExpiry = (batches = [], todayKey = todayInBusinessTz()) => {
  const soonest = new Map();
  batches.forEach((batch) => {
    if (!batch?.expiryDate || number(batch.remainingQtyBaseUnit) <= 0) return;
    const key = `${idOf(batch.godownId)}:${idOf(batch.stockItemId)}`;
    const days = daysLeft(batch.expiryDate, todayKey);
    if (!soonest.has(key) || days < soonest.get(key)) soonest.set(key, days);
  });
  return soonest;
};

export const expiryKey = (row) => `${idOf(row.godownId)}:${idOf(row.stockItemId)}`;

export const FILTERS = Object.freeze(["all", "low", "out", "expiring"]);

/** Rows after the search box and the chosen chip; items that need attention first, then A–Z. */
export const visibleRows = (rows = [], { query = "", filter = "all", expiry = new Map(), days = DEFAULT_EXPIRY_WINDOW } = {}) => {
  const needle = query.trim().toLowerCase();
  const soon = (row) => expiry.has(expiryKey(row)) && expiry.get(expiryKey(row)) <= days;
  return rows
    .filter((row) => !needle || String(row.stockItemId?.name || "").toLowerCase().includes(needle) || String(row.stockItemId?.stockGroupId?.name || "").toLowerCase().includes(needle))
    .filter((row) => filter === "all" || (filter === "expiring" ? soon(row) : stockHealth(row) === filter))
    .sort((a, b) => String(a.stockItemId?.name || "").localeCompare(String(b.stockItemId?.name || "")));
};

/** How many rows each chip would show, for the numbers on the chips. */
export const chipCounts = (rows = [], expiry = new Map(), days = DEFAULT_EXPIRY_WINDOW) => ({
  all: rows.length,
  low: rows.filter((row) => stockHealth(row) === "low").length,
  out: rows.filter((row) => stockHealth(row) === "out").length,
  expiring: rows.filter((row) => expiry.has(expiryKey(row)) && expiry.get(expiryKey(row)) <= days).length
});
