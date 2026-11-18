import { Distribution } from "../../models/FlowModels.js";

export const listDistributionLogs = (scope = {}) => Distribution.find(scope)
  .populate({ path: "purchaseOrderId", populate: { path: "indentId", select: "indentNo" } })
  .sort({ createdAt: -1 });

export const getDistributionDetails = async (distributionId) => {
  const distribution = await Distribution.findById(distributionId)
    .populate({ path: "allocations.stockItemId", select: "name" })
    .populate({ path: "allocations.godownId", select: "name" });
  if (!distribution) return null;
  return {
    distributionId: distribution._id,
    logs: distribution.allocations.map((item) => ({
      itemId: item.stockItemId?._id, itemName: item.stockItemId?.name || "Unknown Item",
      destination: item.godownId?.name || "Direct Delivery", quantity: item.qtyBaseUnit,
    })),
  };
};

export const listDistributionLeftovers = async () => {
  const docs = await Distribution.find().sort({ createdAt: -1 });
  const leftovers = docs.flatMap((distribution) => distribution.leftovers.map((line) => ({ ...line.toObject(), distributionId: distribution._id })));
  return leftovers.filter((line) => line.qtyBaseUnit > 0);
};
