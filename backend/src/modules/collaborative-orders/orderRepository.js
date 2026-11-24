import mongoose from "mongoose";
import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";
import { fail } from "../../shared/httpErrors.js";

/** Fields shared by detail responses and list summaries. */
const populateOrderSummary = (query) => query
  .populate("createdBy", "name")
  .populate("createdByGodown", "name")
  .populate("statusChangedBy", "name")
  .populate("supplierId", "name fssaiLicence")
  .populate("supplierByProduct.supplierId", "name fssaiLicence")
  .populate("contributions.items.ticketId", "status reason receivedQtyBaseUnit resolution.acceptedQtyBaseUnit resolution.reorderShortfall raisedAt")
  .populate("contributions.userId", "name")
  .populate("contributions.godownId", "name")
  .populate({ path: "contributions.adminChange.before.stockItemId", select: "name nameTe unitId", populate: { path: "unitId", select: "symbol" } })
  .populate({
    path: "contributions.items.stockItemId",
    select: "name nameTe imageUrl unitId stockGroupId brand productCode soldInPacks packs expiryRequired",
    populate: [{ path: "unitId", select: "name symbol" }, { path: "stockGroupId", select: "name" }],
  });

/** Applies the complete detail projection used by the current admin and kitchen order screens. */
export const populateOrderDetails = (query) => populateOrderSummary(query)
  .populate("events.actorId", "name")
  .populate("events.godownId", "name")
  .populate({ path: "events.items.stockItemId", select: "name nameTe unitId", populate: { path: "unitId", select: "symbol" } });

export const requireOrderById = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw fail(404, "Collaborative purchase order not found");
  const order = await populateOrderDetails(CollaborativePurchaseOrder.findById(id));
  if (!order) throw fail(404, "Collaborative purchase order not found");
  return order;
};

export const listOrders = async ({ filter, page, limit, includeHistory = true }) => {
  const query = CollaborativePurchaseOrder.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit);
  const [orders, total] = await Promise.all([
    includeHistory ? populateOrderDetails(query) : populateOrderSummary(query.select("-events")),
    CollaborativePurchaseOrder.countDocuments(filter),
  ]);
  if (includeHistory) return { orders, total };
  // The summary leaves the history out, so a cancelled order's step (rejected in Planning or cancelled later) is read from its
  // cancel entry alone (Anand, 2026-11-24: Planning › Rejected).
  const cancelledIds = orders.filter((order) => order.status === "cancelled").map((order) => order._id);
  if (!cancelledIds.length) return { orders, total };
  const cancels = await CollaborativePurchaseOrder.find({ _id: { $in: cancelledIds } }, { events: { $elemMatch: { toStatus: "cancelled" } } }).lean();
  const from = new Map(cancels.map((entry) => [String(entry._id), entry.events?.[0]?.fromStatus || null]));
  return { orders: orders.map((order) => (from.has(String(order._id)) ? { ...order.toObject(), cancelledFrom: from.get(String(order._id)) } : order)), total };
};
