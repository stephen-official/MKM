import mongoose from "mongoose";
import { assertKitchenCanUse } from "../../catalog/productService.js";
import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";
import { Godown } from "../../models/InventoryModels.js";
import { eventItems, orderEvent } from "../../ordering/orderEvents.js";
import { fail } from "../../shared/httpErrors.js";
import { isSuperAdmin } from "../../utils/roles.js";
import {
  isRejected, keepApprovedLines, lineKey, liveLines, normalizeCollaborativeItems, pickLines, productOf,
} from "./orderContributionRules.js";

// `alsoToBuy`: the super admin's Change items and Remove kitchen also work on an approved order, until it is bought (2026-11-24).
const reviewableOrder = async (orderId, message = "This order can no longer be changed", { alsoToBuy = false } = {}) => {
  if (!mongoose.isValidObjectId(orderId)) throw fail(404, "Collaborative purchase order not found");
  const order = await CollaborativePurchaseOrder.findById(orderId);
  if (!order) throw fail(404, "Collaborative purchase order not found");
  if (!["open", "closed", ...(alsoToBuy ? ["approved"] : [])].includes(order.status)) throw fail(409, message, "ORDER_CLOSED");
  return order;
};

const shareOf = (order, godownId) => {
  const share = order.contributions.find((entry) => String(entry.godownId) === String(godownId));
  if (!share) throw fail(404, "That kitchen is not on this order");
  return share;
};

const sameLines = (a, b) => a.length === b.length && a.every((line) => {
  const match = b.find((other) => lineKey(other) === lineKey(line));
  return match && Number(match.qtyBaseUnit) === Number(line.qtyBaseUnit)
    && Number(match.packQuantity || 0) === Number(line.packQuantity || 0);
});

const snapshotOf = (items) => items.map((line) => ({
  stockItemId: line.stockItemId,
  qtyBaseUnit: line.qtyBaseUnit,
  packId: line.packId || null,
  packName: line.packName || "",
  packQuantity: line.packQuantity ?? null,
}));

/**
 * After an admin changed a kitchen's items (from `previous`, a snapshot taken before the change), tell the kitchen:
 * adminChange.before keeps what it last saw until it taps OK. Both the super-admin items popup and Change & approve
 * (POST /:id/adjust) go through here, so the kitchen gets one notice for either.
 */
const noteAdminChange = (share, previous, actor) => {
  const before = share.adminChange?.before?.length ? share.adminChange.before : previous;
  // Changed back to what the kitchen last saw: nothing to tell it.
  share.adminChange = sameLines(before, share.items) ? null : { before, changedAt: new Date(), changedBy: actor.sub };
};

/** The lines that differ between two item lists, as event items: fromQtyBaseUnit null = added, qtyBaseUnit null = removed. */
const changedEventItems = (beforeLines, afterLines) => {
  const live = (lines) => new Map(lines.filter((line) => !isRejected(line)).map((line) => [lineKey(line), line]));
  const was = live(beforeLines);
  const now = live(afterLines);
  const item = (line, fromQtyBaseUnit, qtyBaseUnit) => ({
    stockItemId: line.stockItemId?._id || line.stockItemId,
    packId: line.packId || null,
    fromQtyBaseUnit,
    qtyBaseUnit,
  });
  const changes = [];
  for (const [key, old] of was) {
    const next = now.get(key);
    if (!next) changes.push(item(old, old.qtyBaseUnit, null));
    else if (Number(next.qtyBaseUnit) !== Number(old.qtyBaseUnit)) changes.push(item(old, old.qtyBaseUnit, next.qtyBaseUnit));
  }
  for (const [key, line] of now) if (!was.has(key)) changes.push(item(line, null, line.qtyBaseUnit));
  return changes;
};

/**
 * Purchasing › To buy (Anand, 2026-11-24): the super admin rewrites a kitchen's list before the order is bought: quantities up or
 * down, items removed or added. Every line kept or added is approved (the order already is); removed lines drop off; lines turned
 * down earlier stay as they were and cannot be asked for again. The kitchen is shown what changed, as in Planning.
 */
const replaceToBuyItems = async (order, share, items, actor) => {
  if (share.rejectedAt) throw fail(409, "This kitchen was removed from the order and can no longer be changed", "SHARE_REJECTED");
  const rejected = share.items.filter(isRejected);
  const rejectedByKey = new Map(rejected.map((line) => [lineKey(line), line]));
  // The editor sends turned-down lines back untouched; those are not new asks.
  const wanted = items.filter((line) => Number(rejectedByKey.get(lineKey(line))?.qtyBaseUnit) !== Number(line.qtyBaseUnit));
  const rejectedProducts = new Set(rejected.map(productOf));
  if (wanted.some((line) => rejectedProducts.has(productOf(line)))) {
    throw fail(409, "An item turned down for this kitchen cannot be added back on this order", "LINE_REJECTED");
  }
  if (wanted.length === 0) throw fail(400, "Keep at least one item; to take the kitchen off the order, remove the kitchen");
  const current = new Map(liveLines(share).map((line) => [lineKey(line), line]));
  await assertKitchenCanUse({ role: "user" }, wanted.map(productOf).filter((id) => ![...current.values()].some((line) => productOf(line) === id)));
  const stamp = { approvedAt: new Date(), approvedBy: actor.sub };
  const next = wanted.map((line) => {
    const was = current.get(lineKey(line));
    return was ? { ...line, approvedAt: was.approvedAt || stamp.approvedAt, approvedBy: was.approvedBy || stamp.approvedBy } : { ...line, ...stamp };
  });
  const all = [...next, ...rejected.map((line) => (line.toObject ? line.toObject() : line))];
  if (sameLines(share.items, all)) return { order, changed: false };
  const previous = snapshotOf(share.items);
  share.items = all;
  share.updatedAt = new Date();
  noteAdminChange(share, previous, actor);
  order.events.push(orderEvent(actor, "items_changed", { godownId: share.godownId, items: changedEventItems(previous, share.items) }));
  await order.save();
  return { order, changed: true };
};

export const replaceKitchenItems = async ({ orderId, godownId, input, actor }) => {
  const items = normalizeCollaborativeItems(input.items);
  if (!items) throw fail(400, "Add at least one item with a valid quantity");
  const order = await reviewableOrder(orderId, "Items can only be changed until the order is bought", { alsoToBuy: true });
  const share = shareOf(order, godownId);
  if (order.status === "approved") return replaceToBuyItems(order, share, items, actor);
  if (share.approvedAt) throw fail(409, "This kitchen's items have been approved and can no longer be changed", "SHARE_APPROVED");
  // A rejection is final: an edit would put live items back on the share, and Approve all would then buy them.
  if (share.rejectedAt) throw fail(409, "This kitchen's items have been rejected and can no longer be changed", "SHARE_REJECTED");
  // Products new to this kitchen's list must be ones a kitchen may order; lines it already had may stay.
  const had = new Set(share.items.map(productOf));
  await assertKitchenCanUse({ role: "user" }, items.map((line) => line.stockItemId).filter((id) => !had.has(String(id))));
  const next = keepApprovedLines(share.items, items);
  if (sameLines(share.items, next)) return { order, changed: false };
  const previous = snapshotOf(share.items);
  share.items = next;
  share.updatedAt = new Date();
  noteAdminChange(share, previous, actor);
  order.events.push(orderEvent(actor, "items_changed", { godownId: share.godownId, items: changedEventItems(previous, share.items) }));
  await order.save();
  return { order, changed: true };
};

/**
 * Super-admin: add items for a kitchen while the order waits for approval or is approved (Anand, 2026-11-20). A kitchen not on
 * the order joins it with these items; a kitchen already on it gets them added to its list (same item and pack: quantities add up).
 * Either way the added lines are approved straight away, and the kitchen is told what changed (adminChange, as for Change items).
 * A product that was turned down for this kitchen on this order cannot be added back (LINE_REJECTED), as for the kitchen itself.
 */
export const addKitchenItems = async ({ orderId, godownId, input, actor }) => {
  const items = normalizeCollaborativeItems(input?.items);
  if (!items) throw fail(400, "Add at least one item with a valid quantity");
  if (!mongoose.isValidObjectId(orderId)) throw fail(404, "Collaborative purchase order not found");
  const order = await CollaborativePurchaseOrder.findById(orderId);
  if (!order) throw fail(404, "Collaborative purchase order not found");
  if (!["closed", "approved"].includes(order.status)) {
    throw fail(409, order.status === "open" ? "The order is still open: the kitchen can add its own items until it closes" : "Items can only be added until the order is bought", "ORDER_CLOSED");
  }
  if (!mongoose.isValidObjectId(godownId) || !(await Godown.exists({ _id: godownId, active: { $ne: false } }))) throw fail(400, "Choose an active kitchen");
  let share = order.contributions.find((entry) => String(entry.godownId) === String(godownId));
  const had = new Set((share?.items || []).map(productOf));
  await assertKitchenCanUse({ role: "user" }, items.map((line) => line.stockItemId).filter((id) => !had.has(String(id))));
  const turnedDown = new Set((share?.items || []).filter(isRejected).map(productOf));
  if (items.some((line) => turnedDown.has(String(line.stockItemId)))) {
    throw fail(409, "An item turned down for this kitchen cannot be added back on this order", "LINE_REJECTED");
  }

  const now = new Date();
  const stamp = { approvedAt: now, approvedBy: actor.sub };
  const previous = share ? snapshotOf(share.items) : [];
  if (!share) {
    order.contributions.push({ godownId, userId: actor.sub, items: [], addedAt: now, updatedAt: now });
    share = order.contributions[order.contributions.length - 1];
  }
  for (const line of items) {
    const same = share.items.find((existing) => lineKey(existing) === lineKey(line));
    if (same) {
      same.qtyBaseUnit = Number(same.qtyBaseUnit) + Number(line.qtyBaseUnit);
      if (line.packId) same.packQuantity = Number(same.packQuantity || 0) + Number(line.packQuantity || 0);
      if (!same.approvedAt) Object.assign(same, stamp);
    } else share.items.push({ ...line, ...stamp });
  }
  // Every line still wanted is decided: the kitchen counts as approved (no longer as rejected, now that it has items to get).
  if (liveLines(share).every((line) => line.approvedAt)) {
    if (!share.approvedAt) Object.assign(share, stamp);
    Object.assign(share, { rejectedAt: null, rejectedBy: null, rejectionReason: "" });
  }
  share.updatedAt = now;
  noteAdminChange(share, previous, actor);
  order.events.push(orderEvent(actor, "items_changed", { godownId: share.godownId, items: changedEventItems(previous, share.items) }));
  await order.save();
  return order;
};

export const approveCollaborativeOrder = async ({ orderId, input, actor }) => {
  const { godownId, items } = input || {};
  if (godownId !== undefined && !mongoose.isValidObjectId(godownId)) throw fail(400, "Choose a kitchen on this order");
  if (items !== undefined && (!godownId || !Array.isArray(items) || items.length === 0)) throw fail(400, "Choose the kitchen and the items to approve");
  const order = await reviewableOrder(orderId, "This order can no longer be approved");
  const stamp = { approvedAt: new Date(), approvedBy: actor.sub };
  // Rejected lines stay rejected; a share whose remaining items were rejected is not approved.
  const approved = [];
  const approveLines = (lines) => lines.filter((line) => !line.approvedAt && !isRejected(line))
    .forEach((line) => { Object.assign(line, stamp); approved.push(line); });
  const approveShare = (share) => {
    approveLines(share.items);
    if (!share.approvedAt && !share.rejectedAt && liveLines(share).length > 0) Object.assign(share, stamp);
  };

  if (!godownId) {
    if (!order.contributions.some((share) => liveLines(share).length > 0)) {
      throw fail(409, "This order has no approved items left; cancel it instead", "NO_ITEMS_TO_APPROVE");
    }
    order.contributions.forEach(approveShare);
    order.events.push(orderEvent(actor, "approved", { fromStatus: order.status, toStatus: "approved" }));
    Object.assign(order, { status: "approved", statusChangedAt: stamp.approvedAt, statusChangedBy: actor.sub });
  } else {
    const share = shareOf(order, godownId);
    if (!items) {
      if (share.rejectedAt) throw fail(409, "This kitchen's items have been rejected", "SHARE_REJECTED");
      if (share.approvedAt) throw fail(409, "This kitchen's items have already been approved", "SHARE_APPROVED");
      if (liveLines(share).length === 0) throw fail(409, "All of this kitchen's items were rejected; there is nothing to approve", "NO_ITEMS_TO_APPROVE");
      approveShare(share);
    } else {
      const chosen = pickLines(share, items);
      if (chosen.length === 0) throw fail(404, "Those items are not in this kitchen's share");
      if (chosen.some(isRejected)) throw fail(409, "Rejected items cannot be approved; the kitchen can ask for them on a new order", "LINE_REJECTED");
      // A pick without packId names every pack of the product, so already-approved siblings are skipped, not refused.
      if (chosen.every((line) => line.approvedAt)) throw fail(409, "Approved items cannot be approved again", "LINE_APPROVED");
      approveLines(chosen);
    }
    order.events.push(orderEvent(actor, "approved", { godownId, items: eventItems(approved) }));
  }
  await order.save();
  return order;
};

/**
 * Purchasing › To buy (Anand, 2026-11-24): the super admin takes a whole kitchen off the order before it is bought, with a reason the
 * kitchen sees. Single items are removed with Change items instead. The last kitchen cannot be removed: cancel the order then.
 */
const removeToBuyKitchen = async (order, share, items, stamp, actor) => {
  if (!isSuperAdmin(actor.role)) throw fail(403, "Only the super admin can remove a kitchen once the order is approved");
  if (items !== undefined) throw fail(400, "On an approved order, remove single items with Change items");
  const live = liveLines(share);
  if (live.length === 0) throw fail(409, "This kitchen has no items left on the order", "NO_ITEMS_TO_REJECT");
  if (!order.contributions.some((other) => other !== share && liveLines(other).length > 0)) {
    throw fail(409, "This is the only kitchen left on the order; cancel the order instead", "LAST_KITCHEN");
  }
  live.forEach((line) => Object.assign(line, stamp));
  Object.assign(share, stamp);
  // fromStatus "approved" tells this removal apart from a Planning rejection (WhatsApp: "taken off the order").
  order.events.push(orderEvent(actor, "rejected", { godownId: share.godownId, items: eventItems(live), note: stamp.rejectionReason, fromStatus: "approved" }));
  await order.save();
  return order;
};

export const rejectCollaborativeOrderItems = async ({ orderId, input, actor }) => {
  const { godownId, items } = input || {};
  if (!godownId || !mongoose.isValidObjectId(godownId)) throw fail(400, "Choose a kitchen on this order");
  if (items !== undefined && (!Array.isArray(items) || items.length === 0)) throw fail(400, "Choose the items to reject");
  const reason = String(input.reason || "").trim();
  if (!reason) throw fail(400, "Give a reason the kitchen will see", "REASON_REQUIRED");
  if (reason.length > 500) throw fail(400, "Reason must be 500 characters or fewer");
  const order = await reviewableOrder(orderId, "This order can no longer be changed", { alsoToBuy: true });
  const share = shareOf(order, godownId);
  if (share.rejectedAt) throw fail(409, "This kitchen's items have already been rejected", "SHARE_REJECTED");
  const stamp = { rejectedAt: new Date(), rejectedBy: actor.sub, rejectionReason: reason };
  if (order.status === "approved") return removeToBuyKitchen(order, share, items, stamp, actor);
  if (share.approvedAt) throw fail(409, "This kitchen's items have been approved", "SHARE_APPROVED");
  if (!items) {
    const rest = share.items.filter((line) => !line.approvedAt && !isRejected(line));
    if (rest.length === 0) throw fail(409, "Every item of this kitchen has already been decided; there is nothing to reject", "NO_ITEMS_TO_REJECT");
    rest.forEach((line) => Object.assign(line, stamp));
    Object.assign(share, stamp);
    order.events.push(orderEvent(actor, "rejected", { godownId, items: eventItems(rest), note: reason }));
  } else {
    const chosen = pickLines(share, items);
    if (chosen.length === 0) throw fail(404, "Those items are not in this kitchen's share");
    if (chosen.some((line) => line.approvedAt)) throw fail(409, "Approved items cannot be rejected", "LINE_APPROVED");
    if (chosen.some(isRejected)) throw fail(409, "These items have already been rejected", "LINE_REJECTED");
    chosen.forEach((line) => Object.assign(line, stamp));
    order.events.push(orderEvent(actor, "rejected", { godownId, items: eventItems(chosen), note: reason }));
  }
  await order.save();
  return order;
};

export const adjustCollaborativeOrderQuantity = async ({ orderId, input, actor }) => {
  const { godownId, stockItemId, packId } = input || {};
  if (!godownId || !mongoose.isValidObjectId(godownId)) throw fail(400, "Choose a kitchen on this order");
  if (!mongoose.isValidObjectId(stockItemId)) throw fail(400, "Choose the item to change");
  const quantity = Number(input?.quantity);
  if (input?.quantity === undefined || input?.quantity === null || input?.quantity === ""
    || !Number.isFinite(quantity) || quantity <= 0) throw fail(400, "Enter a quantity above zero; to drop the item, reject it");
  const order = await reviewableOrder(orderId);
  const share = shareOf(order, godownId);
  const [line, other] = pickLines(share, [{ stockItemId, packId }]);
  if (!line) throw fail(404, "That item is not in this kitchen's share");
  if (other) throw fail(400, "This item is ordered in more than one unit; choose the pack");
  if (isRejected(line)) throw fail(409, "Rejected items cannot be changed", "LINE_REJECTED");
  const amount = Number(quantity.toFixed(3));
  const next = line.packId ? { packQuantity: amount, qtyBaseUnit: Number((amount * Number(line.packSize)).toFixed(3)) } : { qtyBaseUnit: amount };
  // Rounded to 3 decimals, a tiny amount becomes 0, which the order cannot hold.
  if (!(next.qtyBaseUnit > 0)) throw fail(400, "That quantity is too small; enter at least 0.001");
  if (next.qtyBaseUnit === Number(line.qtyBaseUnit)) throw fail(400, "That is the quantity already asked for; approve the item instead");
  const now = new Date();
  const fromQtyBaseUnit = Number(line.qtyBaseUnit);
  const previous = snapshotOf(share.items);
  if (line.requestedQtyBaseUnit == null) Object.assign(line, { requestedQtyBaseUnit: line.qtyBaseUnit, requestedPackQuantity: line.packQuantity ?? null });
  Object.assign(line, next, { adjustedAt: now, adjustedBy: actor.sub });
  if (!line.approvedAt) Object.assign(line, { approvedAt: now, approvedBy: actor.sub });
  noteAdminChange(share, previous, actor);
  order.events.push(orderEvent(actor, "quantity_changed", { godownId, items: [{ ...eventItems([line])[0], fromQtyBaseUnit }] }));
  await order.save();
  return order;
};
