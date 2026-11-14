// Pure helpers behind Store › History: what was used and what moved between kitchens, newest first.
import { todayInBusinessTz } from "../../businessTime.js";

const qty = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const lineOf = (item) => ({ name: item?.stockItemId?.name || "Unknown item", qty: `${qty(item?.qtyBaseUnit)} ${item?.stockItemId?.unitId?.symbol || ""}`.trim() });
const time = (value) => (value ? new Date(value).getTime() : 0);

/** Usage records as list entries: when it was recorded, the kitchen, who recorded it and what was used. */
export const usageEntries = (records = []) => records
  .map((record) => ({
    id: record._id, when: record.createdAt, forDate: record.date || "",
    kitchen: record.godownId?.name || "", by: record.userId?.name || "",
    items: (record.items || []).map(lineOf)
  }))
  .sort((a, b) => time(b.when) - time(a.when));

/** Transfers as list entries: when, from → to, how it ended and what moved. */
export const transferEntries = (transfers = []) => transfers
  .map((transfer) => ({
    id: transfer._id, when: transfer.createdAt, status: transfer.status || "pending",
    from: transfer.fromGodownId?.name || "Kitchen", to: transfer.toGodownId?.name || "Kitchen",
    fromId: String(transfer.fromGodownId?._id || transfer.fromGodownId || ""), toId: String(transfer.toGodownId?._id || transfer.toGodownId || ""),
    items: (transfer.items || []).map(lineOf)
  }))
  .sort((a, b) => time(b.when) - time(a.when));

/** A transfer waiting for an answer from the kitchen it was sent to. */
export const isWaiting = (entry) => entry?.status === "pending";

/** Entries on one business day (when it was recorded, in Indian time) and matching a search of item and kitchen names.
 *  While searching, a card lists only the items that match, and cards with no match are left out. */
export const filterEntries = (entries = [], { query = "", date = "" } = {}) => {
  const needle = query.trim().toLowerCase();
  return entries
    .filter((entry) => !date || (entry.when && todayInBusinessTz(new Date(entry.when)) === date))
    .map((entry) => {
      if (!needle) return entry;
      const placeMatches = [entry.kitchen, entry.from, entry.to].some((name) => String(name || "").toLowerCase().includes(needle));
      return placeMatches ? entry : { ...entry, items: entry.items.filter((item) => item.name.toLowerCase().includes(needle)) };
    })
    .filter((entry) => !needle || entry.items.length > 0);
};
