import { asyncRoute, legacyErrorPolicy } from "../shared/httpErrors.js";
import express from "express";
import { notifyKitchen } from "../realtime.js";
import mongoose from "mongoose";
import { authorize } from "../middleware/auth.js";
import { kitchenFilter } from "../middleware/kitchenScope.js";
import { GodownStock, IndentRequest } from "../models/FlowModels.js";
import { isKitchenRole } from "../utils/roles.js";
import { bodyItemIds, requireAvailableProducts } from "../catalog/productService.js";
import { packQuantityMatchesBase, packSnapshot } from "../catalog/packaging.js";
import { createStockBatch } from "../stock/batchService.js";
import { StockItem } from "../models/InventoryModels.js";
import { stockTransaction } from "../shared/stockCommandHttp.js";

const router = express.Router();

export const normalizePositiveItems = (items) => {
  if (!Array.isArray(items) || items.length === 0) return null;
  const merged = new Map();
  for (const item of items) {
    const stockItemId = String(item?.stockItemId || "");
    const quantity = Number(item?.qtyBaseUnit ?? item?.qty);
    if (!mongoose.isValidObjectId(stockItemId) || !Number.isFinite(quantity) || quantity <= 0) return null;
    if (!packQuantityMatchesBase(item, quantity)) return null;
    const existing = merged.get(stockItemId);
    const snapshot = packSnapshot(item);
    if (existing) {
      const samePack = String(existing.packId || "") === String(snapshot.packId || "") &&
        Number(existing.packSize || 0) === Number(snapshot.packSize || 0);
      existing.qtyBaseUnit += quantity;
      if (samePack && snapshot.packId) existing.packQuantity += snapshot.packQuantity;
      else Object.keys(existing).filter((key) => key.startsWith("pack")).forEach((key) => delete existing[key]);
    } else {
      merged.set(stockItemId, { stockItemId, qtyBaseUnit: quantity, ...snapshot });
    }
  }
  return [...merged.values()];
};

export const userOwnsRequest = (request, user) =>
  String(request.userId) === String(user.sub) && String(request.godownId) === String(user.godownId);

router.post("/", authorize(["user"]), requireAvailableProducts(bodyItemIds), asyncRoute(async (req, res) => {

    const items = normalizePositiveItems(req.body.items);
    if (!items) return res.status(400).json({ message: "Add at least one item with a valid quantity" });
    const request = await IndentRequest.create({
      userId: req.user.sub,
      godownId: req.user.godownId,
      items,
      note: String(req.body.note || "").trim(),
      targetDate: req.body.targetDate || null,
    });
    return res.status(201).json(request);

}, legacyErrorPolicy({ status: 500, field: "message", message: "Supply request failed", includeError: true })));

router.get("/me", authorize(["user"]), asyncRoute(async (req, res) => {

    const requests = await IndentRequest.find({ userId: req.user.sub, godownId: req.user.godownId })
      .populate({
        path: "items.stockItemId",
        select: "name unitId imageUrl soldInPacks packs",
        populate: { path: "unitId", select: "symbol" },
      })
      .sort({ createdAt: -1 });
    return res.json(requests);

}, legacyErrorPolicy({ status: 500, field: "message", message: "Failed to fetch supply requests" })));

router.get("/", authorize(["admin"]), asyncRoute(async (req, res) => {

    const requests = await IndentRequest.find(kitchenFilter(req))
      .populate("userId", "name")
      .populate("godownId", "name")
      .populate({
        path: "items.stockItemId",
        select: "name unitId stockGroupId imageUrl soldInPacks packs",
        populate: { path: "unitId", select: "symbol" },
      })
      .sort({ createdAt: -1 });
    return res.json(requests);

}, legacyErrorPolicy({ status: 500, field: "message", message: "Failed to fetch supply requests" })));

router.patch("/:id/confirm", authorize(["admin"]), asyncRoute(async (req, res) => {

    const request = await IndentRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ message: "Supply request not found" });
    if (request.status !== "pending") return res.status(409).json({ message: "Only pending requests can be reviewed" });
    const approvedIds = new Set((req.body.items || []).map((item) => String(item.stockItemId)));
    request.items.forEach((item) => {
      item.status = approvedIds.has(String(item.stockItemId)) ? "approved" : "rejected";
      item.receivedQty = 0;
    });
    request.status = "confirmed";
    request.confirmedAt = new Date();
    request.confirmedBy = req.user.sub;
    await request.save();
    notifyKitchen(request.godownId, "indents");
    return res.json({ success: true, request });

}, legacyErrorPolicy({ status: 500, field: "message", message: "Review failed", includeError: true })));

router.patch("/:id/select-item", authorize(["admin"]), asyncRoute(async (req, res) => {

    const request = await IndentRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ message: "Supply request not found" });
    const item = request.items.find((candidate) => String(candidate.stockItemId) === String(req.body.stockItemId));
    if (!item) return res.status(404).json({ message: "Item not found" });
    item.status = "approved";
    if (["received", "partially_received"].includes(request.status)) request.status = "confirmed";
    await request.save();
    notifyKitchen(request.godownId, "indents");
    return res.json({ success: true, item });

}, legacyErrorPolicy({ status: 500, field: "message", message: "Item update failed", includeError: true })));

router.post("/:id/receive", authorize(["user", "admin"]), asyncRoute(async (req, res) => {
  const session = await mongoose.startSession();
  try {
    const updatedRequest = await stockTransaction(req, session, async () => {
      const request = await IndentRequest.findById(req.params.id).session(session);
      if (!request) throw Object.assign(new Error("Supply request not found"), { status: 404 });
      if (isKitchenRole(req.user.role) && !userOwnsRequest(request, req.user)) {
        throw Object.assign(new Error("You cannot receive another kitchen's delivery"), { status: 403 });
      }
      if (!["confirmed", "partially_received"].includes(request.status)) {
        throw Object.assign(new Error("This delivery is not ready to receive"), { status: 409 });
      }
      const receivedItems = normalizePositiveItems((req.body.items || []).map((item) => ({
        stockItemId: item.stockItemId,
        qtyBaseUnit: item.receivedQty,
      })));
      if (!receivedItems) throw Object.assign(new Error("Enter at least one valid received quantity"), { status: 400 });

      for (const received of receivedItems) {
        const line = request.items.find((item) => String(item.stockItemId) === String(received.stockItemId));
        if (!line || line.status !== "approved") {
          throw Object.assign(new Error("Only approved items can be received"), { status: 400 });
        }
        const remaining = Number(line.qtyBaseUnit) - Number(line.receivedQty || 0);
        if (received.qtyBaseUnit > remaining) {
          throw Object.assign(new Error("Received quantity exceeds the outstanding quantity"), { status: 400 });
        }
        line.receivedQty = Number(line.receivedQty || 0) + received.qtyBaseUnit;
        const checklist = (req.body.items || []).find((item) => String(item.stockItemId) === String(received.stockItemId)) || {};
        const product = await StockItem.findById(line.stockItemId).select("pricePerUnit").session(session);
        await GodownStock.findOneAndUpdate(
          { godownId: request.godownId, stockItemId: line.stockItemId },
          { $inc: { qtyBaseUnit: received.qtyBaseUnit }, $setOnInsert: { thresholdBaseUnit: 0 } },
          { upsert: true, new: true, session },
        );
        await createStockBatch({
          godownId: request.godownId,
          stockItemId: line.stockItemId,
          quantity: received.qtyBaseUnit,
          unitPrice: product?.pricePerUnit,
          sourceType: "indent_receipt",
          sourceId: request._id,
          receivedAt: new Date(),
          expiryDate: checklist.expiryDate || null,
          lotNumber: checklist.lotNumber,
          condition: checklist.condition || "good",
          notes: checklist.notes,
          expectedQtyBaseUnit: remaining,
          createdBy: req.user.sub,
          session,
        });
      }

      const approved = request.items.filter((item) => item.status === "approved");
      const fullyReceived = approved.every((item) => Number(item.receivedQty || 0) >= Number(item.qtyBaseUnit));
      request.status = fullyReceived ? "received" : "partially_received";
      return request.save({ session });
    });
    if (!req.stockCommandReplayed) {
    notifyKitchen(updatedRequest.godownId, "indents");
    notifyKitchen(updatedRequest.godownId, "stock");
    }
    return res.json({ success: true, request: updatedRequest });
  } finally {
    await session.endSession();
  }
}, legacyErrorPolicy({ status: 500, respectStatus: true, field: "message" })));

router.put("/:id", authorize(["user"]), requireAvailableProducts(bodyItemIds), asyncRoute(async (req, res) => {

    const request = await IndentRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ message: "Supply request not found" });
    if (!userOwnsRequest(request, req.user)) return res.status(403).json({ message: "Forbidden" });
    if (request.status !== "pending") return res.status(409).json({ message: "Only pending requests can be edited" });
    const items = normalizePositiveItems(req.body.items);
    if (!items) return res.status(400).json({ message: "Add at least one item with a valid quantity" });
    request.items = items;
    request.note = String(req.body.note || "").trim();
    request.targetDate = req.body.targetDate || null;
    await request.save();
    return res.json({ message: "Supply request updated", request });

}, legacyErrorPolicy({ status: 500, field: "message", message: "Update failed", includeError: true })));

router.patch("/:id/reject", authorize(["admin"]), asyncRoute(async (req, res) => {

    const request = await IndentRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ message: "Supply request not found" });
    if (!["pending", "confirmed"].includes(request.status)) {
      return res.status(409).json({ message: "This request can no longer be rejected" });
    }
    request.items.forEach((item) => { item.status = "rejected"; item.receivedQty = 0; });
    request.status = "rejected";
    await request.save();
    notifyKitchen(request.godownId, "indents");
    return res.json({ success: true, request });

}, legacyErrorPolicy({ status: 500, field: "message", message: "Rejection failed", includeError: true })));

router.delete("/:id", authorize(["user", "admin"]), asyncRoute(async (req, res) => {

    const request = await IndentRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ message: "Supply request not found" });
    if (isKitchenRole(req.user.role) && !userOwnsRequest(request, req.user)) return res.status(403).json({ message: "Forbidden" });
    if (isKitchenRole(req.user.role) && request.status !== "pending") {
      return res.status(409).json({ message: "Only pending requests can be deleted" });
    }
    await request.deleteOne();
    notifyKitchen(request.godownId, "indents");
    return res.json({ success: true, message: "Supply request deleted" });

}, legacyErrorPolicy({ status: 500, field: "message", message: "Delete failed", includeError: true })));

export const indentRequestRoutes = router;
