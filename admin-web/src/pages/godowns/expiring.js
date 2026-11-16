// Pure helpers behind the Expiring tab on Stock Levels: which kitchen batches are expired or about to expire.
import { todayInBusinessTz } from "../../businessTime.js";

/** Windows the admin can pick; 7 days matches the kitchen app's "use first" banners (client-web features/kitchen/expiry.js). */
export const EXPIRY_WINDOWS = Object.freeze([7, 14, 30]);
export const DEFAULT_EXPIRY_WINDOW = 7;

const DAY_MS = 86_400_000;
const utcOf = (key) => {
  const [year, month, day] = String(key).split("-").map(Number);
  return Date.UTC(year, month - 1, day);
};

/** Whole days from todayKey to the batch's expiry (an Indian business date); negative once past. */
export const daysLeft = (expiryIso, todayKey = todayInBusinessTz()) =>
  Math.round((utcOf(todayInBusinessTz(new Date(expiryIso))) - utcOf(todayKey)) / DAY_MS);

export const daysLeftLabel = (days) => {
  if (days < 0) return days === -1 ? "Expired yesterday" : `Expired ${-days} days ago`;
  if (days === 0) return "Expires today";
  return days === 1 ? "1 day left" : `${days} days left`;
};

const nameOf = (ref) => String(ref?.name || "");

/** Batches with stock that are already expired or expire within `days`, most urgent first: [{ batch, daysLeft }]. */
export const expiringBatches = (batches = [], { todayKey = todayInBusinessTz(), days = DEFAULT_EXPIRY_WINDOW } = {}) =>
  batches
    .filter((batch) => batch?.expiryDate && Number(batch.remainingQtyBaseUnit) > 0)
    .map((batch) => ({ batch, daysLeft: daysLeft(batch.expiryDate, todayKey) }))
    .filter((row) => row.daysLeft <= days)
    .sort((a, b) => a.daysLeft - b.daysLeft
      || nameOf(a.batch.godownId).localeCompare(nameOf(b.batch.godownId))
      || nameOf(a.batch.stockItemId).localeCompare(nameOf(b.batch.stockItemId)));

/**
 * How much of a batch's shelf life is used up, as a whole percent: (today - received) / (expiry - received), in Indian
 * business days. 0 on the day it arrived, 100 or more once it has expired. Null when the batch has no expiry date.
 * A batch that expires the day it arrived (no span) counts as 100 from that day and 0 before.
 */
export const shelfUsedPercent = (batch, todayKey = todayInBusinessTz()) => {
  if (!batch?.expiryDate) return null;
  const received = utcOf(todayInBusinessTz(new Date(batch.receivedAt || batch.createdAt || batch.expiryDate)));
  const expiry = utcOf(todayInBusinessTz(new Date(batch.expiryDate)));
  const today = utcOf(todayKey);
  if (expiry <= received) return today >= expiry ? 100 : 0;
  return Math.max(0, Math.round(((today - received) / (expiry - received)) * 100));
};

/** The bar's colour: green under 60%, amber up to 85%, red above that (and once expired). */
export const shelfTone = (percent) => (percent > 85 ? "red" : percent >= 60 ? "amber" : "green");
