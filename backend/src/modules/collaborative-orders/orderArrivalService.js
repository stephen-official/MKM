import mongoose from "mongoose";
import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";
import { eventItems, orderEvent } from "../../ordering/orderEvents.js";
import { fail } from "../../shared/httpErrors.js";
import { isRejected } from "./orderContributionRules.js";
import { isSent } from "./orderDeliveryRules.js";

/*
 * Distribution › Yet to receive (Anand, 2026-11-21): before anything is sent, the admin checks what arrived from the suppliers,
 * item by item in base units. Nothing moves in stock here (kitchens' stock goes up when they receive).
 *  - All of it (or more) arrived: nothing changes for the kitchens; extra is only noted on the order.
 *  - Less arrived: the admin's split says what each kitchen line gets (the screen suggests one in proportion to what each asked
 *    for). A line that gets less keeps what was asked for and shows the change; a line that gets nothing is closed as
 *    "Not delivered". The split may not add up to more than arrived; anything left over is not sent.
 * Body: { items: [{ stockItemId, receivedQtyBaseUnit, split?: [{ godownId, packId, qtyBaseUnit }] }] }: some or all of the items
 * not checked yet (Anand, 2026-11-21: each item can be approved on its own). Once every item is checked the order is ready to send.
 */
const id = (ref) => String(ref?._id || ref || "");
const lineKey = (godownId, packId) => `${id(godownId)}:${packId ? id(packId) : "base"}`;
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.0005;
const round3 = (value) => Number(Number(value).toFixed(3));

export const checkOrderArrival = async ({ orderId, input, actor }) => {
  if (!mongoose.isValidObjectId(orderId)) throw fail(404, "Collaborative purchase order not found");
  const order = await CollaborativePurchaseOrder.findById(orderId);
  if (!order) throw fail(404, "Collaborative purchase order not found");
  if (order.status !== "ordered" || order.completedAt) throw fail(409, "Only a bought order waiting to be received can be checked", "NOT_ORDERED");
  if (!order.pricesApprovedAt) throw fail(409, "Approve the prices before checking what arrived", "PRICES_NOT_APPROVED");
  if (order.arrivalCheckedAt) throw fail(409, "What arrived on this order has already been checked", "ARRIVAL_CHECKED");
  const checked = new Set((order.arrivals || []).map((entry) => id(entry.stockItemId)));
  if (order.contributions.some((share) => share.items.some((line) => isSent(line, share)))) throw fail(409, "Items on this order have already been sent", "ALREADY_DISPATCHED");

  // Every item still wanted, with its kitchen lines.
  const products = new Map();
  for (const share of order.contributions) {
    for (const line of share.items) {
      if (isRejected(line)) continue;
      const key = id(line.stockItemId);
      const entry = products.get(key) || { stockItemId: line.stockItemId, ordered: 0, lines: [] };
      entry.ordered += Number(line.qtyBaseUnit);
      entry.lines.push({ share, line });
      products.set(key, entry);
    }
  }
  const items = Array.isArray(input?.items) ? input.items : [];
  const given = new Map(items.map((item) => [id(item?.stockItemId), item]));
  if (!items.length || given.size !== items.length || [...given.keys()].some((key) => !products.has(key) && !checked.has(key))) {
    throw fail(400, "Say what arrived for items on this order, once each");
  }
  if ([...given.keys()].some((key) => checked.has(key))) throw fail(409, "That item has already been checked", "ITEM_CHECKED");

  const now = new Date();
  const arrivals = [];
  const short = [];
  for (const [key, product] of products) {
    const item = given.get(key);
    if (!item) continue;
    const received = Number(item.receivedQtyBaseUnit);
    if (!Number.isFinite(received) || received < 0) throw fail(400, "Enter what arrived as 0 or more");
    arrivals.push({ stockItemId: product.stockItemId, orderedQtyBaseUnit: round3(product.ordered), receivedQtyBaseUnit: round3(received) });
    if (received >= product.ordered - 0.0005) continue;

    const split = new Map((Array.isArray(item.split) ? item.split : []).map((part) => [lineKey(part?.godownId, part?.packId), Number(part?.qtyBaseUnit)]));
    if (split.size !== product.lines.length || product.lines.some(({ share, line }) => !split.has(lineKey(share.godownId, line.packId)))) {
      throw fail(400, "Split what arrived between every kitchen that asked for it", "SPLIT_REQUIRED");
    }
    let total = 0;
    for (const { share, line } of product.lines) {
      const gets = split.get(lineKey(share.godownId, line.packId));
      if (!Number.isFinite(gets) || gets < 0 || gets > Number(line.qtyBaseUnit) + 0.0005) throw fail(400, "Each kitchen gets between 0 and what it asked for", "BAD_SPLIT");
      if (line.packId && !near(gets / Number(line.packSize), Math.round(gets / Number(line.packSize)))) throw fail(400, "Items asked for in packs are split in whole packs", "BAD_SPLIT");
      total += gets;
    }
    // At most what arrived: bags split in whole bags can leave a little over, which is only noted (like extra).
    if (total > received + 0.0005) throw fail(400, "The kitchens cannot get more than arrived", "BAD_SPLIT");
    short.push({ product, split, received });
  }

  for (const { product, split, received } of short) {
    const closed = new Map();
    for (const { share, line } of product.lines) {
      const gets = round3(split.get(lineKey(share.godownId, line.packId)));
      if (near(gets, line.qtyBaseUnit)) continue;
      if (gets <= 0) {
        Object.assign(line, { rejectedAt: now, rejectedBy: actor.sub, rejectionReason: received > 0 ? "Not delivered: the supplier sent less" : "Not delivered: the supplier did not send it" });
        closed.set(id(share.godownId), [...(closed.get(id(share.godownId)) || []), line]);
        continue;
      }
      const fromQtyBaseUnit = Number(line.qtyBaseUnit);
      if (line.requestedQtyBaseUnit == null) Object.assign(line, { requestedQtyBaseUnit: line.qtyBaseUnit, requestedPackQuantity: line.packQuantity ?? null });
      Object.assign(line, line.packId ? { qtyBaseUnit: gets, packQuantity: Math.round(gets / Number(line.packSize)) } : { qtyBaseUnit: gets });
      Object.assign(line, { adjustedAt: now, adjustedBy: actor.sub });
      order.events.push(orderEvent(actor, "quantity_changed", { godownId: share.godownId, items: [{ ...eventItems([line])[0], fromQtyBaseUnit }], note: "The supplier sent less" }));
    }
    closed.forEach((lines, godownId) => order.events.push(orderEvent(actor, "lines_closed", { godownId, items: eventItems(lines), note: lines[0].rejectionReason })));
  }

  order.arrivals = [...(order.arrivals || []), ...arrivals];
  // Every item checked (an item that did not come at all has no lines left, but is in arrivals): ready to send.
  const done = new Set(order.arrivals.map((entry) => id(entry.stockItemId)));
  if ([...products.keys()].every((key) => done.has(key))) Object.assign(order, { arrivalCheckedAt: now, arrivalCheckedBy: actor.sub });
  // The history names the items checked (2026-11-21), so checks made one item at a time read differently.
  order.events.push(orderEvent(actor, "purchase_updated", {
    items: arrivals.map((entry) => ({ stockItemId: entry.stockItemId, qtyBaseUnit: entry.receivedQtyBaseUnit, fromQtyBaseUnit: entry.orderedQtyBaseUnit })),
    note: short.length ? `Checked what arrived: ${short.length} ${short.length === 1 ? "item" : "items"} came short` : "Checked what arrived: all came",
  }));
  await order.save();
  return order;
};
