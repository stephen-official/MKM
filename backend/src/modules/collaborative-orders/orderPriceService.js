import mongoose from "mongoose";
import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";
import { StockItem } from "../../models/InventoryModels.js";
import { orderEvent } from "../../ordering/orderEvents.js";
import { fail } from "../../shared/httpErrors.js";
import { isRejected } from "./orderContributionRules.js";
import { isSent } from "./orderDeliveryRules.js";

/*
 * Prices on a bought order (Anand, 2026-11-20). One price per item, always per its base unit (per kg, litre or piece; bags
 * are counted in kg, never priced per bag). The super admin fills them in on Purchasing › Bought and approves them all at once:
 * each product's price per unit in Master data is updated, and the order can be sent. Kitchens never see prices.
 */

const productKey = (stockItemId) => String(stockItemId?._id || stockItemId || "");

/** The items an order needs a price for: every product still wanted, [{ key, stockItemId }]. */
export const priceRows = (order) => {
  const rows = new Map();
  for (const share of order.contributions || []) {
    for (const line of share.items || []) {
      if (isRejected(line)) continue;
      const key = productKey(line.stockItemId);
      if (!rows.has(key)) rows.set(key, { key, stockItemId: line.stockItemId?._id || line.stockItemId });
    }
  }
  return [...rows.values()];
};

/** The approved price of one order line per base unit, or null when the order has none. */
export const linePrice = (order, line) => {
  if (!order?.pricesApprovedAt) return null;
  const entry = (order.prices || []).find((row) => productKey(row.stockItemId) === productKey(line.stockItemId));
  return entry ? Number(entry.price) : null;
};

const pricedOrder = async (orderId, session = null) => {
  if (!mongoose.isValidObjectId(orderId)) throw fail(404, "Collaborative purchase order not found");
  const order = await CollaborativePurchaseOrder.findById(orderId).session(session);
  if (!order) throw fail(404, "Collaborative purchase order not found");
  if (order.status !== "ordered") throw fail(409, "Prices are added once the order is bought", "NOT_ORDERED");
  if (order.pricesApprovedAt) throw fail(409, "The prices on this order have been approved", "PRICES_APPROVED");
  if (order.contributions.some((share) => share.items.some((line) => isSent(line, share)))) {
    throw fail(409, "Items on this order have already been sent", "ALREADY_DISPATCHED");
  }
  return order;
};

/** Saves some or all of the prices (each { stockItemId, price } per base unit; price null clears it). Nothing is approved yet. */
export const saveOrderPrices = async ({ orderId, input, actor }) => {
  if (!Array.isArray(input?.prices) || input.prices.length === 0) throw fail(400, "Send prices as a list of { stockItemId, price }");
  const order = await pricedOrder(orderId);
  const rows = new Map(priceRows(order).map((row) => [row.key, row]));
  const kept = new Map((order.prices || []).map((entry) => [productKey(entry.stockItemId), entry]));
  for (const entry of input.prices) {
    const key = productKey(entry?.stockItemId);
    const row = rows.get(key);
    if (!row) throw fail(400, "A price can only be set for items on this order");
    if (entry.price === null || entry.price === "") { kept.delete(key); continue; }
    const price = Number(entry.price);
    if (!Number.isFinite(price) || price <= 0) throw fail(400, "Enter each price as an amount above 0");
    kept.set(key, { stockItemId: row.stockItemId, price: Math.round(price * 100) / 100 });
  }
  order.prices = [...kept.values()];
  order.events.push(orderEvent(actor, "purchase_updated", { note: "Prices updated" }));
  await order.save();
  return order;
};

/** Approves every price at once (each item needs one) and copies them to the products' price per unit in Master data, in one transaction. */
export const approveOrderPrices = async ({ orderId, actor }) => {
  const session = await mongoose.startSession();
  try {
    let approved;
    await session.withTransaction(async () => {
      const order = await pricedOrder(orderId, session);
      const prices = new Map((order.prices || []).map((entry) => [productKey(entry.stockItemId), entry]));
      const rows = priceRows(order);
      if (rows.some((row) => !prices.has(row.key))) throw fail(409, "Add a price for every item before approving", "PRICES_MISSING");
      const now = new Date();
      for (const row of rows) {
        const { price } = prices.get(row.key);
        await StockItem.updateOne({ _id: row.stockItemId }, { $set: { pricePerUnit: price, priceUpdatedAt: now, priceUpdatedBy: actor.sub } }, { session });
      }
      order.pricesApprovedAt = now;
      order.pricesApprovedBy = actor.sub;
      order.events.push(orderEvent(actor, "purchase_updated", { note: "Prices approved" }));
      await order.save({ session });
      approved = order;
    });
    return approved;
  } finally {
    await session.endSession();
  }
};
