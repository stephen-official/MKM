import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";

/** Tests that send items: mark a bought order's prices as approved first (sending waits for them since 2026-11-20). */
export const pricesApproved = (orderId) => CollaborativePurchaseOrder.updateOne(
  { _id: orderId, pricesApprovedAt: null }, { $set: { pricesApprovedAt: new Date() } },
);
