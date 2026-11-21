import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";
import { DeliveryTicket } from "../../models/DeliveryTicketModel.js";
import { eventItems, orderEvent } from "../../ordering/orderEvents.js";
import { fail } from "../../shared/httpErrors.js";
import { text } from "../../shared/text.js";
import { isOrderStatus } from "./orderReadService.js";
import { applyPurchaseDetails, productsWithoutSupplier, purchaseChanges, purchaseSnapshot } from "./orderPurchaseService.js";
import { isRejected, liveLines } from "./orderContributionRules.js";
import { isReceived, isSent } from "./orderDeliveryRules.js";

const TRANSITIONS = {
  open: new Set(["closed", "cancelled"]),
  closed: new Set(["cancelled"]),
  approved: new Set(["ordered", "cancelled"]),
  // An ordered order can be cancelled for what has not arrived yet (what arrived stays in stock), or completed (completeOrder).
  ordered: new Set(["cancelled"]),
  cancelled: new Set(),
};

const CLOSING_LEAD_MS = 48 * 3_600_000;

const requiredReason = (value) => {
  const reason = text(value, 500, "Reason");
  if (!reason) throw fail(400, "Give a reason the kitchen will see", "REASON_REQUIRED");
  return reason;
};

/** Closes every open order whose ordering window has passed. */
export const closeExpiredOrders = (now = new Date()) => CollaborativePurchaseOrder.updateMany(
  { status: "open", closesAt: { $ne: null, $lte: now } },
  [{ $set: {
    status: "closed", statusChangedAt: "$closesAt", statusChangedBy: null,
    events: { $concatArrays: [{ $ifNull: ["$events", []] }, [{
      action: "status_changed", at: "$closesAt", actorId: null, actorRole: "system", godownId: null, items: [],
      fromStatus: "open", toStatus: "closed", note: "Ordering window ended",
    }]] },
  } }],
);

/** Lines that were bought but neither sent nor received: what closing an order leaves undelivered. */
const owedOf = (order) => order.contributions.flatMap((share) =>
  share.items.filter((line) => !isRejected(line) && !isSent(line, share) && !isReceived(line, share)).map((line) => ({ share, line })));

/** An order can only be closed short once nothing is still moving: no open delivery problem, no line on the way. */
const assertNothingMoving = async (order) => {
  if (await DeliveryTicket.exists({ orderId: order._id, status: "open" })) throw fail(409, "Settle the delivery problems on this order first.", "PROBLEMS_OPEN");
  const onTheWay = order.contributions.reduce((sum, share) => sum + share.items.filter((line) => !isRejected(line) && isSent(line, share) && !isReceived(line, share)).length, 0);
  if (onTheWay) throw fail(409, `${onTheWay} ${onTheWay === 1 ? "line is" : "lines are"} on the way. Let the kitchens receive ${onTheWay === 1 ? "it" : "them"} first.`, "LINES_ON_THE_WAY");
};

/**
 * Closes every line that has not arrived (the existing "rejected" line state: never bought, sent or received, left out of the
 * ledger) with the reason the kitchen reads, and records one `lines_closed` event per kitchen. Stock already received stays.
 * Returns what was closed.
 */
const closeOwedLines = (order, reason, actor) => {
  const owed = owedOf(order);
  const now = new Date();
  owed.forEach(({ line }) => { line.rejectedAt = now; line.rejectedBy = actor.sub; line.rejectionReason = reason; });
  // A kitchen whose remaining lines have all been sent (or received) is now dispatched (or delivered), as when its last line arrives.
  order.contributions.forEach((share) => {
    const live = liveLines(share);
    if (!live.length) return;
    if (!share.dispatchedAt && live.every((line) => isSent(line, share))) Object.assign(share, { dispatchedAt: now, dispatchedBy: actor.sub });
    if (!share.deliveredAt && live.every((line) => isReceived(line, share))) Object.assign(share, { deliveredAt: now, deliveredBy: actor.sub });
  });
  const byKitchen = new Map();
  owed.forEach(({ share, line }) => byKitchen.set(String(share.godownId), [...(byKitchen.get(String(share.godownId)) || []), line]));
  byKitchen.forEach((lines, godownId) => order.events.push(orderEvent(actor, "lines_closed", { godownId, items: eventItems(lines), note: reason })));
  return owed;
};

/**
 * "Mark complete": the order was placed and delivered as far as it will be. What has not arrived is closed with a reason, the
 * order reads as delivered, and every kitchen is told what it will not get. Blocked while a delivery problem is open or a line is on
 * the way, and when nothing is owed (there is nothing to complete).
 */
export const completeOrder = async ({ orderId, input, actor }) => {
  const order = await CollaborativePurchaseOrder.findById(orderId);
  if (!order) throw fail(404, "Collaborative purchase order not found");
  if (order.status !== "ordered" || order.completedAt) throw fail(409, "Only an order that has been placed, and not yet completed, can be completed.", "NOT_ORDERED");
  await assertNothingMoving(order);
  if (!owedOf(order).length) throw fail(409, "Everything on this order has already arrived, so there is nothing to complete.", "NOTHING_OWED");
  const note = input?.note === undefined ? "" : text(input.note, 500, "Note");
  const owed = closeOwedLines(order, `Not delivered: the order was completed without this item${note ? `. ${note}` : ""}`, actor);
  order.events.push(orderEvent(actor, "completed", { note: note || `${owed.length} ${owed.length === 1 ? "line" : "lines"} not delivered` }));
  order.completedAt = new Date();
  order.completedBy = actor.sub;
  await order.save();
  return order;
};

export const transitionOrderStatus = async ({ orderId, input, actor }) => {
  const next = String(input.status || "");
  if (!isOrderStatus(next)) throw fail(400, "Status must be open, closed, approved, ordered or cancelled");
  const order = await CollaborativePurchaseOrder.findById(orderId);
  if (!order) throw fail(404, "Collaborative purchase order not found");
  if (next !== order.status && !TRANSITIONS[order.status].has(next)) throw fail(409, `An ${order.status} order cannot move to ${next}`);
  const before = purchaseSnapshot(order);
  // "Mark as ordered" may name the order's supplier or each item's supplier in the same call, and every item still wanted must
  // end up with one: kitchens see the supplier's name and FSSAI licence on every batch they receive.
  if (next === "ordered" && input.supplierId !== undefined) await applyPurchaseDetails(order, { supplierId: input.supplierId });
  if (next === "ordered" && input.supplierOverrides !== undefined) await applyPurchaseDetails(order, { supplierOverrides: input.supplierOverrides });
  if (next === "ordered" && input.deliverByDate !== undefined) await applyPurchaseDetails(order, { deliverByDate: input.deliverByDate });
  if (next === "ordered" && productsWithoutSupplier(order).length) throw fail(400, "Choose a supplier for every item before marking the order as ordered", "SUPPLIER_REQUIRED");
  // Retrying the current status keeps its audit fields; only a supplier named with it is applied.
  if (next === order.status) {
    const note = await purchaseChanges(before, order);
    if (!note) return { order, changed: false };
    order.events.push(orderEvent(actor, "purchase_updated", { note }));
    await order.save();
    return { order, changed: true };
  }
  if (next === "cancelled") order.cancellationReason = requiredReason(input.reason);
  // Cancelling after the order was placed: what has not arrived is closed, what arrived stays in stock.
  if (next === "cancelled" && order.status === "ordered") {
    if (order.completedAt) throw fail(409, "This order was completed, so it cannot be cancelled.", "ALREADY_COMPLETED");
    await assertNothingMoving(order);
    if (!owedOf(order).length) throw fail(409, "Everything on this order has already arrived, so there is nothing to cancel.", "NOTHING_OWED");
    closeOwedLines(order, `Not delivered: the order was cancelled. ${order.cancellationReason}`, actor);
  }
  const note = next === "cancelled" ? order.cancellationReason : await purchaseChanges(before, order);
  order.events.push(orderEvent(actor, "status_changed", { fromStatus: order.status, toStatus: next, note }));
  order.status = next;
  order.statusChangedAt = new Date();
  order.statusChangedBy = actor.sub;
  await order.save();
  return { order, changed: true };
};

export const changeOrderClosingTime = async ({ orderId, input, actor }) => {
  const closesAt = new Date(input?.closesAt ?? "");
  if (Number.isNaN(closesAt.getTime())) throw fail(400, "Send closesAt as a date and time");
  const now = new Date();
  if (closesAt <= now) throw fail(400, "The closing time must be in the future. To close the order now, close it instead.");
  const order = await CollaborativePurchaseOrder.findById(orderId).select("status neededBy closesAt");
  if (!order) throw fail(404, "Collaborative purchase order not found");
  if (order.status !== "open") throw fail(409, "This order is no longer open", "ORDER_CLOSED");
  if (!order.neededBy || closesAt.getTime() > order.neededBy.getTime() - CLOSING_LEAD_MS) {
    throw fail(400, "The order must close at least 2 days before it is needed", "TOO_CLOSE_TO_NEEDED_BY");
  }
  const updated = await CollaborativePurchaseOrder.updateOne(
    { _id: order._id, status: "open", $or: [{ closesAt: null }, { closesAt: { $gt: now } }] },
    { $set: { closesAt }, $push: { events: orderEvent(actor, "closing_time_changed", { fromClosesAt: order.closesAt || null, toClosesAt: closesAt }) } },
  );
  if (updated.matchedCount === 0) throw fail(409, "This order is no longer open", "ORDER_CLOSED");
  return order;
};
