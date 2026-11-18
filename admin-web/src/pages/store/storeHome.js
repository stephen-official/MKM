// Pure helpers behind Store › Home: the counts that need someone's attention, and who they belong to.
import { soonestExpiry, stockHealth, expiryKey } from "./storeStock.js";
import { orderProgress } from "./storeOrders.js";

/** Rows per kitchen name, biggest first: [{ name, count }]. */
export const tally = (rows = [], nameOf) => {
  const counts = new Map();
  rows.forEach((row) => {
    const name = nameOf(row);
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
  });
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

/** "Main 3 · Junior 2": only worth saying when more than one kitchen has something. */
export const splitText = (parts = []) => (parts.length > 1 ? parts.map((part) => `${part.name} ${part.count}`).join(" · ") : "");

const idName = (ref) => ref?.name || "";

/**
 * The tiles. Every input is optional: a list that could not be loaded (null) makes its tiles unknown (count null),
 * so one switched-off page never blanks the whole screen.
 * { requests, orders, tickets, transfers, stocks, batches } -> [{ key, label, hint, count, split, to, attention }]
 */
export const homeTiles = ({ requests = null, orders = null, tickets = null, transfers = null, stocks = null, batches = null } = {}, now = new Date()) => {
  const pendingUsage = requests && requests.filter((row) => row.status === "pending");
  const toApprove = orders && orders.filter((order) => order.status === "closed");
  const onTheWay = orders && orders.filter((order) => { const { step } = orderProgress(order, now); return step === 2 || step === 3; });
  const pendingTransfers = transfers && transfers.filter((row) => (row.status || "pending") === "pending");
  const expiry = stocks && batches ? soonestExpiry(batches) : null;
  const byHealth = (health) => stocks && stocks.filter((row) => stockHealth(row) === health);
  const useFirst = stocks && expiry && stocks.filter((row) => expiry.has(expiryKey(row)) && expiry.get(expiryKey(row)) <= 7);
  const tile = (key, label, hint, rows, nameOf, to, attention = false) => ({
    key, label, hint, to, attention,
    count: rows ? rows.length : null,
    split: rows && nameOf ? splitText(tally(rows, nameOf)) : ""
  });
  return [
    tile("usage", "Usage waiting for approval", "Kitchens asking to record stock usage", pendingUsage, (row) => idName(row.godownId), "/usage/approvals", true),
    tile("orders", "Orders to approve", "Closed to kitchens, waiting for you", toApprove, null, "/purchasing/planning?show=closed", true),
    tile("ontheway", "Orders on the way", "Ordered or dispatched, not delivered yet", onTheWay, null, "/store/orders"),
    tile("problems", "Delivery problems", "Raised by kitchens while receiving", tickets, (row) => idName(row.godownId), "/issues/delivery", true),
    tile("transfers", "Transfers waiting", "Sent, not yet accepted", pendingTransfers, (row) => idName(row.toGodownId), "/stock/transfers"),
    tile("out", "Out of stock", "Nothing left", byHealth("out"), (row) => idName(row.godownId), "/store/stock", true),
    tile("low", "Low stock", "At or under the reorder level", byHealth("low"), (row) => idName(row.godownId), "/store/stock"),
    tile("usefirst", "Use first", "Expired or expiring within 7 days", useFirst, (row) => idName(row.godownId), "/store/stock")
  ];
};
