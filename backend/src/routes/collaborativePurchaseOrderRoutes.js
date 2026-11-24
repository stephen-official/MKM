import express from "express";
import { notifyKitchen, notifyKitchens } from "../realtime.js";
import mongoose from "mongoose";
import { authorize } from "../middleware/auth.js";
import { kitchenFilter } from "../middleware/kitchenScope.js";
import { bodyItemIds, requireAvailableProducts } from "../catalog/productService.js";
import { CollaborativePurchaseOrder } from "../models/CollaborativePurchaseOrderModel.js";
import { asyncRoute, fail, forwardError } from "../shared/httpErrors.js";
import { commandContextFromRequest } from "../shared/stockCommandHttp.js";
import { presentOrder } from "../modules/collaborative-orders/orderPresenter.js";
import { getOrderDetails, getOrderPage } from "../modules/collaborative-orders/orderReadService.js";
import { createCollaborativeOrder, editOwnContribution, joinCollaborativeOrder, leaveCollaborativeOrder } from "../modules/collaborative-orders/orderContributionService.js";
import {
  addKitchenItems, adjustCollaborativeOrderQuantity, approveCollaborativeOrder, rejectCollaborativeOrderItems, replaceKitchenItems,
} from "../modules/collaborative-orders/orderReviewService.js";
import { dispatchCollaborativeOrder } from "../modules/collaborative-orders/orderDispatchService.js";
import { approveOrderPrices, saveOrderPrices } from "../modules/collaborative-orders/orderPriceService.js";
import { checkOrderArrival } from "../modules/collaborative-orders/orderArrivalService.js";
import { receiveCollaborativeOrder } from "../modules/collaborative-orders/orderReceivingService.js";
import { updateOrderPurchaseDetails } from "../modules/collaborative-orders/orderPurchaseService.js";
import { changeOrderClosingTime, closeExpiredOrders, completeOrder, transitionOrderStatus } from "../modules/collaborative-orders/orderLifecycleService.js";
import {
  ORDER_PHOTO_LIMIT_MB, ORDER_VOICE_LIMIT_MB, parseOrderPhoto, parseOrderVoiceNote, uploadOrderPhoto, uploadOrderVoiceNote,
} from "../modules/collaborative-orders/orderUploadService.js";

export const collaborativePurchaseOrderRoutes = express.Router();
const everyone = authorize(["admin", "user"]);
const kitchenOnly = authorize(["user"]);
const adminOnly = authorize(["admin"]);

const errorOverrides = {
  versionConflictMessage: "This order was changed by someone else. Reload and try again.",
};
const route = (handler) => asyncRoute(handler, errorOverrides);

export { closeExpiredOrders } from "../modules/collaborative-orders/orderLifecycleService.js";

collaborativePurchaseOrderRoutes.get("/", everyone, route(async (req, res) => {
    await closeExpiredOrders();
    const { orders, includeHistory, ...pagination } = await getOrderPage(req.query, kitchenFilter(req, "contributions.godownId"));
    return res.json({ items: orders.map((order) => presentOrder(order, req.user, { includeHistory })), ...pagination });
}));

collaborativePurchaseOrderRoutes.post("/", everyone, requireAvailableProducts(bodyItemIds), route(async (req, res) => {
    const order = await createCollaborativeOrder({ input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.status(201).json(presentOrder(await getOrderDetails(order._id), req.user));
}));

collaborativePurchaseOrderRoutes.get("/:id", everyone, route(async (req, res) => {
    await closeExpiredOrders();
    return res.json(presentOrder(await getOrderDetails(req.params.id), req.user));
}));

collaborativePurchaseOrderRoutes.post("/:id/contributions", kitchenOnly, requireAvailableProducts(bodyItemIds), route(async (req, res) => {
    await closeExpiredOrders();
    const order = await joinCollaborativeOrder({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.status(201).json(presentOrder(await getOrderDetails(order._id), req.user));
}));

collaborativePurchaseOrderRoutes.put("/:id/contributions/me", kitchenOnly, requireAvailableProducts(bodyItemIds), route(async (req, res) => {
    await closeExpiredOrders();
    const order = await editOwnContribution({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

collaborativePurchaseOrderRoutes.delete("/:id/contributions/me", kitchenOnly, route(async (req, res) => {
    await closeExpiredOrders();
    const order = await leaveCollaborativeOrder({ orderId: req.params.id, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/**
 * Super-admin: replace one kitchen's items until the order is bought (Anand, 2026-11-03; To buy 2026-11-24). In Planning approved
 * lines stay as they are; on To buy every line can change and all stay approved. The kitchen is shown what changed
 * (adminChange.before → items) until it taps OK.
 */
collaborativePurchaseOrderRoutes.put("/:id/kitchens/:godownId/items", authorize(["super_admin"]), route(async (req, res) => {
    await closeExpiredOrders();
    const { order, changed } = await replaceKitchenItems({ orderId: req.params.id, godownId: req.params.godownId, input: req.body, actor: req.user });
    if (changed) notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/**
 * Super-admin: add items for any kitchen while the order waits for approval or is approved (Anand, 2026-11-20). The items are
 * approved at once; a kitchen not on the order joins it. The kitchen is shown what was added until it taps OK.
 */
collaborativePurchaseOrderRoutes.post("/:id/kitchens/:godownId/items", authorize(["super_admin"]), route(async (req, res) => {
    await closeExpiredOrders();
    const order = await addKitchenItems({ orderId: req.params.id, godownId: req.params.godownId, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/** Kitchen: "OK" on the admin's change — the notice goes away for everyone in that kitchen. */
collaborativePurchaseOrderRoutes.post("/:id/contributions/me/change-seen", kitchenOnly, route(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) throw fail(404, "Collaborative purchase order not found");
    const order = await CollaborativePurchaseOrder.findOneAndUpdate(
      { _id: req.params.id, "contributions.godownId": req.user.godownId },
      { $set: { "contributions.$.adminChange": null } },
      { new: true },
    );
    if (!order) throw fail(404, "Your kitchen is not on this order");
    notifyKitchen(req.user.godownId, "orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/**
 * Admin approval: {} approves every kitchen and closes the order; { godownId } approves that kitchen's whole
 * share; { godownId, items: [{ stockItemId, packId? }] (packId "base" = the loose line only) } approves just those lines. Approved items are locked.
 */
collaborativePurchaseOrderRoutes.post("/:id/approve", adminOnly, route(async (req, res) => {
    await closeExpiredOrders();
    const order = await approveCollaborativeOrder({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/**
 * Admin rejection, always with a reason the kitchen sees: { godownId, reason } rejects every line of that kitchen's
 * share not yet approved and locks the share; { godownId, items: [{ stockItemId, packId? }] (packId "base" = the loose line only), reason } rejects just
 * those lines. A decision is final: approved lines cannot be rejected nor rejected ones approved, and a kitchen that
 * still needs a rejected item asks for it on a new order. The whole order is cancelled through PATCH /:id/status.
 * On To buy (approved, 2026-11-24) only the super admin may reject, and only a whole kitchen, never the last one (LAST_KITCHEN).
 */
collaborativePurchaseOrderRoutes.post("/:id/reject", adminOnly, route(async (req, res) => {
    await closeExpiredOrders();
    const order = await rejectCollaborativeOrderItems({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/**
 * Admin, while reviewing: { godownId, stockItemId, packId? ("base" = loose), quantity } changes one line's quantity (in packs for a
 * pack line, else in the base unit) and approves it. requestedQtyBaseUnit/requestedPackQuantity keep what the kitchen
 * first asked for. Rejected lines cannot be changed; to drop a line, reject it.
 */
collaborativePurchaseOrderRoutes.post("/:id/adjust", adminOnly, route(async (req, res) => {
    await closeExpiredOrders();
    const order = await adjustCollaborativeOrderQuantity({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/**
 * Admin, once the order is placed: {} sends every kitchen's remaining lines; { godownId } sends that kitchen's
 * remaining lines; { godownId, items: [{ stockItemId, packId? }] (packId "base" = the loose line only) } sends just those lines (others can follow later).
 */
collaborativePurchaseOrderRoutes.post("/:id/dispatch", adminOnly, route(async (req, res) => {
    const order = await dispatchCollaborativeOrder({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/** Multer's own errors as { code, message } like every other route error. */
const readUpload = (upload, what, limitMb) => (req, res, next) => upload(req, res, (error) => {
  if (!error) return next();
  const presented = error.code === "LIMIT_FILE_SIZE"
    ? fail(400, `The ${what} is too big. Keep it under ${limitMb} MB.`, "PHOTO_TOO_LARGE")
    : (error.status ? error : fail(400, error.message));
  return forwardError(next, presented, errorOverrides);
});
const readPhoto = readUpload(parseOrderPhoto, "photo", ORDER_PHOTO_LIMIT_MB);
const readVoiceNote = readUpload(parseOrderVoiceNote, "voice note", ORDER_VOICE_LIMIT_MB);

/** Kitchen: upload a voice note for a delivery problem on an order it is on. Returns `{ url }` for `problem.voiceNoteUrl`. */
collaborativePurchaseOrderRoutes.post("/:id/voice-notes", kitchenOnly, readVoiceNote, route(async (req, res) => {
    const url = await uploadOrderVoiceNote({ orderId: req.params.id, godownId: req.user.godownId, file: req.file, baseUrl: `${req.protocol}://${req.get("host")}` });
    return res.status(201).json({ url });
}));

/**
 * Kitchen: upload one receiving photo (goods or label) for an order it is on. Returns `{ url }` to put in the
 * receive body. Stored on Cloudinary when configured, else under this API's /uploads.
 */
collaborativePurchaseOrderRoutes.post("/:id/photos", kitchenOnly, readPhoto, route(async (req, res) => {
    const url = await uploadOrderPhoto({ orderId: req.params.id, godownId: req.user.godownId, file: req.file, baseUrl: `${req.protocol}://${req.get("host")}` });
    return res.status(201).json({ url });
}));

/**
 * Kitchen: "All received". Adds every line that is on the way to the kitchen's stock and marks it received,
 * in one transaction; lines dispatched later are received later. The body carries receiving details per product
 * (`items: [{ stockItemId, photos: { goods, label }, expiryDate, mfgDate, lotNumber, storage, notes }]`); each
 * arriving product needs one entry, extra entries are ignored. Every line becomes a stock batch with a tracking ID
 * and a copy of the order's supplier. A kitchen with a problem raises a concern instead.
 */
collaborativePurchaseOrderRoutes.post("/:id/receive", kitchenOnly, route(async (req, res) => {
    const { replayed } = await receiveCollaborativeOrder({ orderId: req.params.id, input: req.body, actor: req.user, commandContext: commandContextFromRequest(req) });
    if (!replayed) {
    notifyKitchens("orders");
    notifyKitchen(req.user.godownId, "stock");
    }
    return res.json(presentOrder(await getOrderDetails(req.params.id), req.user));
}));

collaborativePurchaseOrderRoutes.patch("/:id/purchase", adminOnly, route(async (req, res) => {
    await closeExpiredOrders();
    const order = await updateOrderPurchaseDetails({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/** Super-admin: prices on a bought order (Anand, 2026-11-20). Save some or all of them, then approve them all at once. */
collaborativePurchaseOrderRoutes.patch("/:id/prices", authorize(["super_admin"]), route(async (req, res) => {
    const order = await saveOrderPrices({ orderId: req.params.id, input: req.body, actor: req.user });
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/** Approving copies each price to the product in Master data and opens sending to the kitchens. */
collaborativePurchaseOrderRoutes.post("/:id/prices/approve", authorize(["super_admin"]), route(async (req, res) => {
    const order = await approveOrderPrices({ orderId: req.params.id, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/** Admin: what arrived from the suppliers (Distribution › Yet to receive); short items are split between the kitchens. */
collaborativePurchaseOrderRoutes.post("/:id/arrival", adminOnly, route(async (req, res) => {
    const order = await checkOrderArrival({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

collaborativePurchaseOrderRoutes.patch("/:id/status", adminOnly, route(async (req, res) => {
    await closeExpiredOrders();
    const { order, changed } = await transitionOrderStatus({ orderId: req.params.id, input: req.body, actor: req.user });
    if (changed) notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/**
 * Admin: "Mark complete" for a placed order that did not fully arrive. What has not arrived is closed with a reason the kitchens
 * read; stock already received stays. Body: { note? }. See completeOrder.
 */
collaborativePurchaseOrderRoutes.post("/:id/complete", adminOnly, route(async (req, res) => {
    await closeExpiredOrders();
    const order = await completeOrder({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    notifyKitchens("stock");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));

/** Super-admin: move an open order's closing time later or earlier. Closing it right now stays PATCH /:id/status. */
collaborativePurchaseOrderRoutes.patch("/:id/closing-time", authorize(["super_admin"]), route(async (req, res) => {
    await closeExpiredOrders();
    const order = await changeOrderClosingTime({ orderId: req.params.id, input: req.body, actor: req.user });
    notifyKitchens("orders");
    return res.json(presentOrder(await getOrderDetails(order._id), req.user));
}));
