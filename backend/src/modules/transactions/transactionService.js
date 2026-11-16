import mongoose from "mongoose";
import { Consumption, Distribution, PurchaseOrder, Transfer } from "../../models/FlowModels.js";
import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";
import { Godown, StockItem } from "../../models/InventoryModels.js";
import { StockBatch } from "../../models/StockBatchModel.js";
import { Supplier } from "../../models/SupplierModel.js";
import { User } from "../../models/User.js";
import { businessDateOf, windowFor } from "../../executive/params.js";
import {
  STATUS_LABELS, oldPurchaseStatus, packText, parsePeriod, sharedOrderStatus, shortRef, sumKnown,
} from "./transactionRules.js";

/* Every usage record, purchase (shared orders and the old buying list) and transfer in a period, one row per
   record, newest first. Read-only. Money shown is only money that was recorded: the price at issue for usage,
   the batch prices a transfer carried, the received batches of a shared order, an old order's total.
   `kitchenId` (a super admin viewing as one kitchen) narrows every source to that kitchen: its usage, transfers either way,
   the shared orders it is on (only its own lines and received value) and the old buying-list orders distributed to it. */

const ROW_CAP = 5000; // per source; a year of every kitchen stays well under it

const idOf = (value) => (value ? String(value) : null);

const lookup = async (Model, ids, select, extra) => {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  let query = Model.find({ _id: { $in: unique } }).select(select).lean();
  if (extra) query = extra(query);
  return new Map((await query).map((doc) => [String(doc._id), doc]));
};

export const listTransactions = async (query, { kitchenId = null } = {}) => {
  const { from, to } = parsePeriod(query);
  const { start, end } = windowFor(from, to);
  const inWindow = { $gte: start, $lt: end };

  // The old buying list has no kitchen of its own; a distribution says which kitchens an order went to.
  const oldOrderIds = kitchenId ? await Distribution.distinct("purchaseOrderId", { "allocations.godownId": kitchenId }) : null;
  const [usage, transfers, shared, oldOrders] = await Promise.all([
    Consumption.find({ date: { $gte: from, $lte: to }, ...(kitchenId ? { godownId: kitchenId } : {}) }).sort({ createdAt: -1 }).limit(ROW_CAP).lean(),
    Transfer.find({ createdAt: inWindow, ...(kitchenId ? { $or: [{ fromGodownId: kitchenId }, { toGodownId: kitchenId }] } : {}) }).sort({ createdAt: -1 }).limit(ROW_CAP).lean(),
    CollaborativePurchaseOrder.find({ createdAt: inWindow, ...(kitchenId ? { "contributions.godownId": kitchenId } : {}) }).sort({ createdAt: -1 }).limit(ROW_CAP).lean(),
    PurchaseOrder.find({ createdAt: inWindow, ...(kitchenId ? { _id: { $in: oldOrderIds } } : {}) }).sort({ createdAt: -1 }).limit(ROW_CAP).lean(),
  ]);

  const [receivedValues, distributions] = await Promise.all([
    shared.length
      ? StockBatch.aggregate([
        { $match: { sourceType: "collaborative_order", sourceId: { $in: shared.map((order) => order._id) }, ...(kitchenId ? { godownId: new mongoose.Types.ObjectId(String(kitchenId)) } : {}) } },
        { $group: {
          _id: "$sourceId",
          value: { $sum: { $multiply: ["$receivedQtyBaseUnit", { $ifNull: ["$unitPrice", 0] }] } },
          unpriced: { $sum: { $cond: [{ $eq: ["$unitPrice", null] }, 1, 0] } },
        } },
      ])
      : [],
    oldOrders.length
      ? Distribution.find({ purchaseOrderId: { $in: oldOrders.map((order) => order._id) } }).select("purchaseOrderId allocations.godownId").lean()
      : [],
  ]);

  const lineProducts = (lines) => lines.map((line) => line.stockItemId);
  const productIds = [
    ...usage.flatMap((row) => lineProducts(row.items || [])),
    ...transfers.flatMap((row) => lineProducts(row.items || [])),
    ...shared.flatMap((order) => (order.contributions || []).flatMap((share) => lineProducts(share.items || []))),
    ...oldOrders.flatMap((order) => lineProducts(order.items || [])),
  ];
  const godownIds = [
    ...usage.map((row) => row.godownId),
    ...transfers.flatMap((row) => [row.fromGodownId, row.toGodownId]),
    ...shared.flatMap((order) => (order.contributions || []).map((share) => share.godownId)),
    ...distributions.flatMap((dist) => (dist.allocations || []).map((allocation) => allocation.godownId)),
  ];
  const userIds = [
    ...usage.map((row) => row.userId),
    ...transfers.flatMap((row) => [row.createdBy, row.acceptedBy]),
    ...shared.map((order) => order.createdBy),
  ];
  const supplierIds = shared.flatMap((order) => [order.supplierId, ...(order.supplierByProduct || []).map((entry) => entry.supplierId)]);

  const [products, godowns, users, suppliers] = await Promise.all([
    lookup(StockItem, productIds, "name unitId stockGroupId", (q) => q.populate("unitId", "symbol").populate("stockGroupId", "name")),
    lookup(Godown, godownIds, "name"),
    lookup(User, userIds, "name email"),
    lookup(Supplier, supplierIds, "name"),
  ]);

  const kitchen = (id) => (id ? { id: String(id), name: godowns.get(String(id))?.name || "Removed kitchen" } : null);
  const person = (id) => {
    const user = id && users.get(String(id));
    return user ? (user.name || user.email) : null;
  };
  const product = (id) => {
    const doc = products.get(String(id));
    return {
      productId: idOf(id),
      name: doc?.name || "Removed product",
      group: doc?.stockGroupId?.name || "",
      unit: doc?.unitId?.symbol || "",
    };
  };
  const distinctKitchens = (ids) => {
    const seen = new Map();
    for (const id of ids) if (id && !seen.has(String(id))) seen.set(String(id), kitchen(id));
    return [...seen.values()];
  };
  const row = (fields) => ({ ...fields, statusLabel: STATUS_LABELS[fields.status] || fields.status, itemCount: new Set(fields.items.map((line) => line.productId)).size });

  const usageRows = usage.map((record) => {
    const items = (record.items || []).map((line) => ({
      ...product(line.stockItemId), qty: Number(line.qtyBaseUnit) || 0, pack: packText(line), value: line.amountAtIssue ?? null,
    }));
    const total = sumKnown(items.map((line) => line.value));
    return row({
      id: String(record._id), kind: "usage", source: record.sourceType || "direct",
      at: record.createdAt, day: record.date,
      reference: shortRef("USE", record._id), kitchens: distinctKitchens([record.godownId]),
      status: "recorded", by: person(record.userId), supplier: null,
      items, value: total.value, valueComplete: total.complete, note: record.reason || "",
    });
  });

  const transferRows = transfers.map((record) => {
    const items = (record.items || []).map((line) => {
      const allocations = line.batchAllocations || [];
      const priced = allocations.length && allocations.every((allocation) => allocation.unitPrice != null);
      return {
        ...product(line.stockItemId), qty: Number(line.qtyBaseUnit) || 0, pack: "",
        value: priced ? allocations.reduce((sum, allocation) => sum + Number(allocation.qtyBaseUnit) * Number(allocation.unitPrice), 0) : null,
      };
    });
    const total = sumKnown(items.map((line) => line.value));
    return row({
      id: String(record._id), kind: "transfer", source: null,
      at: record.createdAt, day: businessDateOf(record.createdAt),
      reference: shortRef("TR", record._id),
      kitchens: distinctKitchens([record.fromGodownId, record.toGodownId]),
      from: kitchen(record.fromGodownId), to: kitchen(record.toGodownId),
      status: record.status || "pending", by: person(record.createdBy), acceptedBy: person(record.acceptedBy), supplier: null,
      items, value: total.value, valueComplete: total.complete, note: "",
    });
  });

  const received = new Map(receivedValues.map((entry) => [String(entry._id), entry]));
  const sharedRows = shared.map((order) => {
    const shares = (order.contributions || []).filter((share) => !kitchenId || String(share.godownId) === String(kitchenId));
    const items = shares.flatMap((share) => (share.items || []).map((line) => ({
      ...product(line.stockItemId), qty: Number(line.qtyBaseUnit) || 0, pack: packText(line),
      kitchen: kitchen(share.godownId)?.name || "", value: null,
    })));
    const status = sharedOrderStatus(order);
    const got = received.get(String(order._id));
    const supplierNames = [...new Set([order.supplierId, ...(order.supplierByProduct || []).map((entry) => entry.supplierId)]
      .filter(Boolean).map((id) => suppliers.get(String(id))?.name).filter(Boolean))];
    return row({
      id: String(order._id), kind: "purchase", source: "shared_order",
      at: order.createdAt, day: businessDateOf(order.createdAt),
      reference: order.orderNo, kitchens: distinctKitchens(shares.map((share) => share.godownId)),
      status, by: person(order.createdBy), supplier: supplierNames.join(", ") || null,
      items,
      // Only what has been received has a recorded price: the stock batches each receipt created.
      value: got ? Math.round(got.value * 100) / 100 : null,
      valueComplete: Boolean(got) && got.unpriced === 0 && status === "delivered",
      note: order.title || order.note || "", invoiceNo: order.invoiceNo || "",
    });
  });

  const kitchensByOrder = new Map();
  for (const dist of distributions) {
    const key = String(dist.purchaseOrderId);
    kitchensByOrder.set(key, [...(kitchensByOrder.get(key) || []), ...(dist.allocations || []).map((allocation) => allocation.godownId)]);
  }
  const oldRows = oldOrders.map((order) => {
    const items = (order.items || []).map((line) => ({
      ...product(line.stockItemId), qty: Number(line.qtyBaseUnit || line.receivedQty || line.orderedQty) || 0, pack: packText(line),
      value: line.amount ?? null,
    }));
    return row({
      id: String(order._id), kind: "purchase", source: "old_buying_list",
      at: order.createdAt, day: businessDateOf(order.createdAt),
      reference: shortRef("PO", order._id), kitchens: distinctKitchens((kitchensByOrder.get(String(order._id)) || []).filter((id) => !kitchenId || String(id) === String(kitchenId))),
      status: oldPurchaseStatus(order), by: null, supplier: null,
      items, value: Number.isFinite(order.totalAmount) ? order.totalAmount : null, valueComplete: Number.isFinite(order.totalAmount), note: "",
    });
  });

  const rows = [...usageRows, ...transferRows, ...sharedRows, ...oldRows]
    .sort((a, b) => new Date(b.at) - new Date(a.at) || (a.id < b.id ? 1 : -1));
  const truncated = [usage, transfers, shared, oldOrders].some((list) => list.length >= ROW_CAP);
  return { rows, period: { from, to }, truncated };
};
