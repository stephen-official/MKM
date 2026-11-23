import mongoose from "mongoose";
import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";
import { eventItems, orderEvent } from "../../ordering/orderEvents.js";
import { fail } from "../../shared/httpErrors.js";
import { isRejected, liveLines, pickLines } from "./orderContributionRules.js";
import { isSent } from "./orderDeliveryRules.js";

export const dispatchCollaborativeOrder = async ({ orderId, input, actor }) => {
  const { godownId, items } = input || {};
  if (godownId !== undefined && !mongoose.isValidObjectId(godownId)) throw fail(400, "Choose a kitchen on this order");
  if (items !== undefined && (!godownId || !Array.isArray(items) || items.length === 0)) {
    throw fail(400, "Choose the kitchen and the items to dispatch");
  }
  const order = await CollaborativePurchaseOrder.findById(orderId);
  if (!order) throw fail(404, "Collaborative purchase order not found");
  if (order.status !== "ordered") throw fail(409, "Mark the order as ordered before dispatching it", "NOT_ORDERED");
  // Sending opens once the prices are approved (Anand, 2026-11-20). Orders that were already being sent before then carry on.
  const started = order.contributions.some((share) => share.items.some((line) => isSent(line, share)));
  if (!order.pricesApprovedAt && !started) throw fail(409, "Approve the prices on Purchasing › Bought before sending", "PRICES_NOT_APPROVED");
  // Then check what arrived from the suppliers (Distribution › Yet to receive, 2026-11-21).
  if (!order.arrivalCheckedAt && !started) throw fail(409, "Check what arrived on Distribution › Yet to receive before sending", "ARRIVAL_NOT_CHECKED");

  const shares = godownId
    ? order.contributions.filter((entry) => String(entry.godownId) === String(godownId))
    : order.contributions;
  if (shares.length === 0) throw fail(404, "That kitchen is not on this order");
  const stamp = { dispatchedAt: new Date(), dispatchedBy: actor.sub };
  let sent = 0;
  for (const share of shares) {
    let lines = share.items;
    if (items) {
      lines = pickLines(share, items);
      if (lines.length === 0) throw fail(404, "Those items are not in this kitchen's share");
    }
    const sending = lines.filter((line) => !isRejected(line) && !isSent(line, share));
    for (const line of sending) { Object.assign(line, stamp); sent += 1; }
    if (sending.length) order.events.push(orderEvent(actor, "dispatched", { godownId: share.godownId, items: eventItems(sending) }));
    const live = liveLines(share);
    if (!share.dispatchedAt && live.length > 0 && live.every((line) => isSent(line, share))) Object.assign(share, stamp);
  }
  if (sent === 0) throw fail(409, "These items have already been dispatched", "ALREADY_DISPATCHED");
  await order.save();
  return order;
};
