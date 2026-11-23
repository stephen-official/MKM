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
  return { orders, total };
};
