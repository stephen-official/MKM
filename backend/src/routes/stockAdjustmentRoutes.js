import { asyncRoute, legacyErrorPolicy } from "../shared/httpErrors.js";
import express from "express";
import mongoose from "mongoose";
import { authorize } from "../middleware/auth.js";
import { notifyKitchen } from "../realtime.js";
import { stockTransaction } from "../shared/stockCommandHttp.js";
import { StockItem } from "../models/InventoryModels.js";
import { logActivity } from "../modules/activity/activityLogger.js";
import { adjustStock, changeStockThreshold, stockAdjustmentInput, openingBalanceInput, recordOpeningBalance, recordStockCount, removeStockRecord, stockCountInput } from "../modules/stock-adjustments/stockAdjustmentService.js";

export const stockAdjustmentRoutes = express.Router();
const adminOnly = authorize(["admin"]);
const superAdminOnly = authorize(["super_admin"]);
const productName = async (id, session) => (await StockItem.findById(id).select("name").session(session).lean())?.name || "a product";

stockAdjustmentRoutes.post("/opening-balances", superAdminOnly, asyncRoute(async (req, res) => {
  const input = openingBalanceInput(req.body);
  const session = await mongoose.startSession();
  try {
    const result = await stockTransaction(req, session, () => recordOpeningBalance({ input, actor: req.user, session }));
    if (!req.stockCommandReplayed) notifyKitchen(input.godownId, "stock");
    return res.status(201).json(result);
  } finally {
    await session.endSession();
  }
}, legacyErrorPolicy({ field: "message", message: "Opening balance failed", includeError: true, respectStatus: true, publicMessageOnly: true, specials: [{ matches: (error) => error?.code === 11000, status: 409, body: { message: "An opening balance already exists for this kitchen and product" } }] })));

// Add or remove a quantity with a reason (stocktake, spoilage). Super admin only for now; open to admins later by choice.
// New endpoint: errors are { code, message }.
stockAdjustmentRoutes.post("/stock-adjustments", superAdminOnly, asyncRoute(async (req, res) => {
  const input = stockAdjustmentInput(req.body);
  const session = await mongoose.startSession();
  try {
    const result = await stockTransaction(req, session, () => adjustStock({ input, actor: req.user, session }));
    if (!req.stockCommandReplayed) notifyKitchen(input.godownId, "stock");
    return res.status(201).json(result);
  } finally {
    await session.endSession();
  }
}));

// A stock count sheet (Stock › Levels › Import): every counted amount that differs from the stock becomes an adjustment with the
// sheet's reason, all in one transaction. Super admin only, like a single adjustment. New endpoint: errors are { code, message }.
stockAdjustmentRoutes.post("/stock-counts", superAdminOnly, asyncRoute(async (req, res) => {
  const input = stockCountInput(req.body);
  const session = await mongoose.startSession();
  try {
    const result = await stockTransaction(req, session, () => recordStockCount({ input, actor: req.user, session }));
    if (!req.stockCommandReplayed) [...new Set(result.changed.map((row) => row.godownId))].forEach((godownId) => notifyKitchen(godownId, "stock"));
    return res.status(201).json(result);
  } finally {
    await session.endSession();
  }
}));

stockAdjustmentRoutes.post("/godown-stocks/:id/threshold", adminOnly, asyncRoute(async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const stock = await stockTransaction(req, session, async () => {
      const changed = await changeStockThreshold({ stockRecordId: req.params.id, thresholdBaseUnit: req.body.thresholdBaseUnit, session });
      if (changed) {
        await logActivity({ actor: req.user, area: "stock", action: "stock.threshold", kitchenId: changed.godownId, entityType: "GodownStock", entityId: changed._id,
          summary: `Set the low-stock level of ${await productName(changed.stockItemId, session)} at {kitchen} to ${changed.thresholdBaseUnit}` }, { session });
      }
      return changed;
    });
    if (!req.stockCommandReplayed) notifyKitchen(stock?.godownId, "stock");
    res.json(stock);
  } finally {
    await session.endSession();
  }
}, legacyErrorPolicy({ status: 500, field: "message", message: "Threshold update failed", includeError: true })));

stockAdjustmentRoutes.delete("/godown-stocks/:id", adminOnly, asyncRoute(async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const deletedStock = await stockTransaction(req, session, async () => {
      const removed = await removeStockRecord({ stockRecordId: req.params.id, session });
      if (removed) {
        await logActivity({ actor: req.user, area: "stock", action: "stock.removed", kitchenId: removed.godownId, entityType: "GodownStock", entityId: removed._id,
          summary: `Removed the stock record of ${await productName(removed.stockItemId, session)} at {kitchen}; ${removed.qtyBaseUnit} was written off` }, { session });
      }
      return removed;
    });
    if (!deletedStock) return res.status(404).json({ message: "Stock item not found" });
    if (!req.stockCommandReplayed) notifyKitchen(deletedStock.godownId, "stock");
    res.json({ success: true, message: "Stock item removed" });
  } finally {
    await session.endSession();
  }
}, legacyErrorPolicy({ status: 500, field: "message" })));
