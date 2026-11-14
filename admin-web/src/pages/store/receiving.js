// Pure helpers for receiving a delivery for a kitchen (Store › Orders). Adapted from the kitchen app's
// client-web/src/features/kitchen/receiving.js so the admin asks for exactly what the server checks:
// two photos, an expiry date (unless the product says otherwise), storage, and optional dates and batch number.
// Problem reports (short, damaged...) come in a later step, so they are not here yet.
import { lineDelivery } from "../sharedOrders/sharedOrders.js";
import { todayInBusinessTz } from "../../businessTime.js";

const idOf = (ref) => String(ref?._id || ref || "");
const DAY_MS = 86_400_000;

export const productIdOf = (line) => idOf(line?.stockItemId);
/** One form per order line, so different packs of one product never share details. */
export const receiptKeyOf = (line) => `${productIdOf(line)}${line?.packId ? `:${idOf(line.packId)}` : ""}`;

/** Lines of one kitchen's share that are on the way, i.e. what "Receive delivery" takes in. */
export const arrivingLines = (order, share) =>
  order?.status === "ordered" && share ? (share.items || []).filter((line) => lineDelivery(line, share) === "On the way") : [];

/** Whether the admin asks for an expiry date on this product (on unless turned off). */
export const expiryNeeded = (line) => line?.stockItemId?.expiryRequired !== false;

export const EXPIRY_CHIPS = Object.freeze([
  { key: "1w", label: "1 week", days: 7 },
  { key: "1m", label: "1 month", months: 1 },
  { key: "3m", label: "3 months", months: 3 },
  { key: "6m", label: "6 months", months: 6 },
  { key: "1y", label: "1 year", months: 12 }
]);
export const STORAGE_OPTIONS = Object.freeze([
  { key: "room", label: "Room" },
  { key: "fridge", label: "Fridge" },
  { key: "freezer", label: "Freezer" }
]);

const dateOfKey = (key) => { const [y, m, d] = String(key).split("-").map(Number); return Number.isFinite(y + m + d) ? new Date(Date.UTC(y, m - 1, d)) : null; };

/** YYYY-MM-DD for a chip counted from `todayKey` (1 month from 31 Jan lands on the last day of February). */
export const expiryFromChip = (key, todayKey) => {
  const chip = EXPIRY_CHIPS.find((candidate) => candidate.key === key);
  const date = dateOfKey(todayKey);
  if (!chip || !date) return "";
  if (chip.days) return new Date(date.getTime() + chip.days * DAY_MS).toISOString().slice(0, 10);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + chip.months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date.toISOString().slice(0, 10);
};

/** The expiry the central store set for this product on the order (bulk buys), as YYYY-MM-DD, or "". */
export const adminExpiryFor = (order, line) =>
  (order?.expiryByProduct || []).find((entry) => idOf(entry.stockItemId) === productIdOf(line))?.expiryDate || "";

/** A blank form; pass the central store's expiry to start from it. */
export const emptyReceipt = (expiryDate = "") => ({ photos: { goods: "", label: "" }, expiryDate, mfgDate: "", lotNumber: "", storage: "room" });

/** What still stops this product from being received, in plain words. Empty when it is ready. */
export const receiptProblems = (line, form = emptyReceipt(), todayKey = todayInBusinessTz()) => {
  const problems = [];
  if (!form.photos?.goods) problems.push("Photo of the goods");
  if (!form.photos?.label) problems.push("Photo of the label");
  if (!form.expiryDate && expiryNeeded(line)) problems.push("Expiry date");
  if (form.expiryDate && form.expiryDate < todayKey) problems.push("Expiry date has passed, so it cannot be accepted");
  if (form.mfgDate && form.mfgDate > todayKey) problems.push("Manufacture date is in the future");
  return problems;
};

export const receiptReady = (lines, forms, todayKey) =>
  lines.length > 0 && lines.every((line) => receiptProblems(line, forms[receiptKeyOf(line)], todayKey).length === 0);

/** The body for POST /:id/receive. */
export const receiptPayload = (lines, forms) => ({
  items: lines.map((line) => {
    const form = forms[receiptKeyOf(line)] || emptyReceipt();
    return {
      stockItemId: productIdOf(line),
      ...(line.packId ? { packId: idOf(line.packId) } : {}),
      photos: { goods: form.photos.goods, label: form.photos.label },
      expiryDate: form.expiryDate || undefined,
      mfgDate: form.mfgDate || undefined,
      lotNumber: form.lotNumber?.trim() || undefined,
      storage: form.storage || undefined
    };
  })
});
