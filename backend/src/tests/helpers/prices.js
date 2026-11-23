import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";

/**
 * Tests that send items: a bought order must first have its prices approved (2026-11-20) and what arrived checked (2026-11-21).
 * This marks both done, as if everything arrived.
 */
export const readyToSend = (orderId) => CollaborativePurchaseOrder.updateOne(
  { _id: orderId }, [{ $set: { pricesApprovedAt: { $ifNull: ["$pricesApprovedAt", "$$NOW"] }, arrivalCheckedAt: { $ifNull: ["$arrivalCheckedAt", "$$NOW"] } } }],
);
