// Purchasing (Anand, 2026-11-18): three tabs by the order's next job. Planning = gathering and approval, Orders = approved and
// waiting to be placed with a supplier, Distribution = placed (sending, on the way, problems), delivered and cancelled.
// Each order sits on exactly one tab, under one status word.
import { orderStage } from "../sharedOrders/sharedOrders.js";
import { viewOf } from "../store/storeOrders.js";
import { orderTitle } from "../planning/planning.js";

export const PURCHASING_WORDS = Object.freeze({
  planning: [
    { value: "all", label: "All", tone: "blue" },
    { value: "open", label: "Open to join", tone: "green" },
    { value: "closed", label: "Needs approval", tone: "amber" },
  ],
  orders: [
    { value: "toPlace", label: "To place", tone: "amber" },
  ],
  distribution: [
    { value: "toSend", label: "To send", tone: "amber" },
    { value: "onTheWay", label: "On the way", tone: "blue" },
    { value: "problem", label: "Problem", tone: "red" },
    { value: "delivered", label: "Delivered", tone: "green" },
    { value: "cancelled", label: "Cancelled", tone: "grey" },
    { value: "all", label: "All", tone: "blue" },
  ],
});
/** The word a tab opens on: the one with work waiting. */
export const DEFAULT_WORD = Object.freeze({ planning: "all", orders: "toPlace", distribution: "toSend" });

/** One name for an order on every tab and popup: its own title, else "Order for <needed-by day>". */
export const orderName = (order) => order?.title || orderTitle(order);

export const purchasingTab = (order) => {
  if (order?.status === "open" || order?.status === "closed") return "planning";
  if (order?.status === "approved") return "orders";
  return "distribution";
};

const SENDING = new Set(["Needs to be dispatched", "Incomplete dispatch"]);
/** The status word an order falls under on its tab. */
export const purchasingWord = (order, now = new Date()) => {
  switch (order?.status) {
    case "open": return "open";
    case "closed": return "closed";
    case "approved": return "toPlace";
    case "cancelled": return "cancelled";
    default: {
      if (viewOf(order, now) === "delivered" || order?.completedAt) return "delivered";
      const stage = orderStage(order);
      if (stage === "Problem to settle") return "problem";
      return SENDING.has(stage) ? "toSend" : "onTheWay";
    }
  }
};

/** Needed-by has passed and the goods have not even been sent. */
export const isLate = (order, now = new Date()) => Boolean(order?.neededBy) && new Date(order.neededBy).getTime() < now.getTime()
  && ["open", "closed", "toPlace", "toSend"].includes(purchasingWord(order, now));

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
