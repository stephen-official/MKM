// Pure helpers behind Store › Orders: every shared order, where it is on the way to the kitchens, read-only.
import { orderStage, shareStage } from "../sharedOrders/sharedOrders.js";
import { timeLeft } from "../planning/planning.js";

const ON_THE_WAY = new Set(["Dispatched", "Incomplete dispatch", "Partly received", "Problem to settle", "Delivered"]);
const time = (value) => (value ? new Date(value).getTime() : Number.NaN);

/**
 * Where an order is on the card's five steps (Open to join, Needs approval, Ordered, On the way, Delivered), and the
 * words under the tracker. step is null for a cancelled order, which has no tracker.
 */
export const orderProgress = (order, now = new Date()) => {
  switch (order?.status) {
    case "cancelled": return { step: null, caption: "Cancelled" };
    case "open": return { step: 0, caption: `Open to join · ${timeLeft(order.closesAt, now)}` };
    case "closed": return { step: 1, caption: "Needs approval" };
    case "approved": return { step: 1, caption: "Approved · not ordered yet" };
    default: {
      const stages = (order?.contributions || []).map((share) => shareStage(order, share));
      const wanted = stages.filter((stage) => stage !== "Not approved" && stage !== "Not delivered");
      if (wanted.length > 0 && wanted.every((stage) => stage === "Delivered")) return { step: 4, caption: order.completedAt ? "Completed" : "Delivered" };
      if (wanted.some((stage) => ON_THE_WAY.has(stage))) return { step: 3, caption: orderStage(order) };
      return { step: 2, caption: "Ordered" };
    }
  }
};

export const VIEWS = Object.freeze(["ongoing", "delivered", "cancelled"]);

export const viewOf = (order, now = new Date()) => {
  const { step } = orderProgress(order, now);
  return step === null ? "cancelled" : step === 4 ? "delivered" : "ongoing";
};

/** Orders of one view. Ongoing: soonest needed first (no date last). Others: most recently changed first. */
export const ordersIn = (orders = [], view = "ongoing", now = new Date()) => orders
  .filter((order) => viewOf(order, now) === view)
  .sort((a, b) => {
    if (view !== "ongoing") return time(b.updatedAt) - time(a.updatedAt) || 0;
    const [x, y] = [time(a.neededBy), time(b.neededBy)];
    return Number.isNaN(x) || Number.isNaN(y) ? Number.isNaN(x) - Number.isNaN(y) : x - y;
  });

export const viewCounts = (orders = [], now = new Date()) => {
  const counts = { ongoing: 0, delivered: 0, cancelled: 0 };
  orders.forEach((order) => { counts[viewOf(order, now)] += 1; });
  return counts;
};

const idOf = (ref) => String(ref?._id || ref || "");

/** Kitchens may be added to (or taken off) an order only while it is open. */
export const canAddKitchens = (order) => order?.status === "open";

/** Active kitchens (the central store too) that are not on the order yet. */
export const kitchensToJoin = (order, kitchens = []) => {
  const on = new Set((order?.contributions || []).map((share) => idOf(share.godownId)));
  return kitchens.filter((kitchen) => kitchen.active !== false && !on.has(idOf(kitchen))).sort((a, b) => a.name.localeCompare(b.name));
};

/** A kitchen can leave an open order unless it opened it or something of its is already approved (the server checks the same). */
export const canLeave = (order, share) => order?.status === "open"
  && idOf(share?.godownId) !== idOf(order?.createdByGodown)
  && !share?.approvedAt
  && !(share?.items || []).some((line) => line.approvedAt);

/* --- the shared list toolbar on Store › Orders --- */

/** The kitchens on an order (names), for the Kitchen filter. An order on several kitchens belongs under each. */
export const kitchenNamesOf = (order) => [...new Set((order?.contributions || []).map((share) => share.godownId?.name).filter(Boolean))];

/** What the search box looks at: the order's title and number, who started it, its kitchens and its items. */
export const orderSearchText = (order, title = "", itemNames = []) => [title, order?.orderNo, order?.createdByGodown?.name, ...kitchenNamesOf(order), ...itemNames]
  .filter(Boolean).join(" ").toLowerCase();

export const matchesSearch = (order, query, title, itemNames) => {
  const needle = String(query || "").trim().toLowerCase();
  return !needle || orderSearchText(order, title, itemNames).includes(needle);
};
