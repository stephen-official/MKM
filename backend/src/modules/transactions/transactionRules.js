import { daysInclusive, isIsoDate, MAX_SPAN_DAYS } from "../../executive/params.js";
import { fail } from "../../shared/httpErrors.js";

/* The Transactions page lists every past record of one of three kinds, one row per record. These rules are the
   pure part: which period may be asked for, and what a record's status is called. */

export const TRANSACTION_KINDS = Object.freeze(["usage", "purchase", "transfer"]);

/** A period is two business dates (YYYY-MM-DD, `to` inclusive), at most a year apart. */
export const parsePeriod = ({ from, to } = {}) => {
  if (!isIsoDate(from) || !isIsoDate(to)) throw fail(400, "Choose a start and an end date.", "INVALID_PERIOD");
  if (to < from) throw fail(400, "The end date is before the start date.", "INVALID_PERIOD");
  if (daysInclusive(from, to) > MAX_SPAN_DAYS) throw fail(400, `Choose at most ${MAX_SPAN_DAYS} days at a time.`, "PERIOD_TOO_LONG");
  return { from, to };
};

/* Status keys per kind, with the words the page shows. Shared-order words match the Planning card tracker. */
export const STATUS_LABELS = Object.freeze({
  recorded: "Recorded",
  pending: "Waiting to be accepted",
  accepted: "Accepted",
  rejected: "Rejected",
  open: "Open to join",
  closed: "Needs approval",
  approved: "Approved",
  ordered: "Ordered",
  on_the_way: "On the way",
  delivered: "Delivered",
  completed: "Completed",
  cancelled: "Cancelled",
  waiting_to_distribute: "Waiting to distribute",
  distributed: "Distributed",
});

/** A shared order's step. Once ordered, the kitchens' shares tell how far it has got. */
export const sharedOrderStatus = (order) => {
  const shares = order.contributions || [];
  if (order.status === "ordered" && order.completedAt) return "completed"; // closed short on purpose: what arrived, arrived
  if (order.status === "ordered" && shares.length) {
    if (shares.every((share) => share.deliveredAt)) return "delivered";
    if (shares.some((share) => share.dispatchedAt || share.items?.some((line) => line.dispatchedAt))) return "on_the_way";
  }
  return order.status;
};

export const oldPurchaseStatus = (order) => (order.status === "distributed" ? "distributed" : "waiting_to_distribute");

/** "TR-1A2B3C": a short handle for records that have no number of their own. */
export const shortRef = (prefix, id) => `${prefix}-${String(id).slice(-6).toUpperCase()}`;

/** Sum of the amounts that are known; `complete` says whether every one was. Rounded once, at the end. */
export const sumKnown = (amounts) => {
  let total = 0;
  let complete = amounts.length > 0;
  let any = false;
  for (const amount of amounts) {
    if (amount == null || !Number.isFinite(Number(amount))) { complete = false; continue; }
    total += Number(amount);
    any = true;
  }
  return { value: any ? Math.round(total * 100) / 100 : null, complete };
};

/** "2 × 25 kg bag" when a line was entered in packs, else "". */
export const packText = (line) => (line?.packQuantity && line?.packName ? `${line.packQuantity} × ${line.packName}` : "");
