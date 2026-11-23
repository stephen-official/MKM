import express from "express";
import { authorize } from "../middleware/auth.js";
import { isKitchenRole } from "../utils/roles.js";
import { Notification } from "../models/FlowModels.js";
import { io, notifyKitchen } from "../realtime.js";
import { asyncRoute, fail, forwardError } from "../shared/httpErrors.js";
import { storePhoto } from "../stock/photoStorage.js";
import { logActivity } from "../modules/activity/activityLogger.js";
import { acknowledgeIssue, answerIssue, kitchenIssues, officeIssues, raiseIssue, readOfficeContact, recordWhatsapp, waitingCounts, writeOfficeContact } from "../modules/issues/issueService.js";
import { ORDER_PHOTO_LIMIT_MB, parseOrderPhoto } from "../modules/collaborative-orders/orderUploadService.js";

/**
 * Issues kitchens raise with the office: damaged stock, messages and complaints, equipment repairs. A kitchen raises one
 * and reads its own with the office's answer; the super admin sees them all, marks one "being looked at" and answers it.
 * Errors are { code, message }.
 */
export const issueRoutes = express.Router();

const kitchenOnly = authorize(["user"]);
const superAdminOnly = authorize(["super_admin"]);
const route = (handler) => asyncRoute(handler, { serverErrorMessage: "Issues are unavailable" });
const kitchenId = (req) => (req.kitchenScope?.all === false ? req.kitchenScope.id : null);

// Kitchen: one photo for an issue; returns { url } for `photoUrl`.
const readPhoto = (req, res, next) => parseOrderPhoto(req, res, (error) => {
  if (!error) return next();
  const presented = error.code === "LIMIT_FILE_SIZE" ? fail(400, `The photo is too big. Keep it under ${ORDER_PHOTO_LIMIT_MB} MB.`, "PHOTO_TOO_LARGE") : (error.status ? error : fail(400, error.message));
  return forwardError(next, presented);
});
issueRoutes.post("/photos", kitchenOnly, readPhoto, route(async (req, res) => {
  if (!req.file) throw fail(400, "Choose a photo to upload.", "PHOTO_REQUIRED");
  const url = await storePhoto({ buffer: req.file.buffer, mimetype: req.file.mimetype, folder: "issues", baseUrl: `${req.protocol}://${req.get("host")}` });
  return res.status(201).json({ url });
}));

// Kitchen: raise an issue.
issueRoutes.post("/", kitchenOnly, route(async (req, res) => {
  const issue = await raiseIssue({ body: req.body, actor: req.user });
  const notification = await Notification.create({ type: "issue_created", severity: "info", payload: { message: `${issue.kitchen?.name || "A kitchen"}: ${issue.category}`, issueId: issue._id, godownId: issue.kitchen?._id } });
  io.to("admins").emit("issue_created", { id: issue._id, kind: issue.kind, notification });
  return res.status(201).json(issue);
}));

// Kitchen: this kitchen's issues with the office's answers.
issueRoutes.get("/me", kitchenOnly, route(async (req, res) => res.json(await kitchenIssues({ godownId: req.user.godownId }))));

// The office's WhatsApp number: a kitchen reads it to message the office; the super admin sets it. Admins also read the
// delivery address for the supplier sheets (2026-11-21). Before /:id.
issueRoutes.get("/office-contact", authorize(["user", "admin"]), route(async (req, res) => res.json(await readOfficeContact({ admin: !isKitchenRole(req.user.role) }))));
issueRoutes.put("/office-contact", superAdminOnly, route(async (req, res) => {
  const saved = await writeOfficeContact({ body: req.body, actor: req.user });
  const summary = req.body?.whatsapp === undefined ? "Changed the delivery address" : saved.whatsapp ? "Changed the office WhatsApp number" : "Removed the office WhatsApp number";
  await logActivity({ actor: req.user, area: "settings", action: "settings.office_contact", summary });
  return res.json(saved);
}));

// Super admin: how many are waiting (tab counts, alert strip). Before /:id so "counts" is not read as an id.
issueRoutes.get("/counts", superAdminOnly, route(async (req, res) => res.json(await waitingCounts({ kitchenId: kitchenId(req) }))));

// Super admin: the list. ?kind=&status=waiting|open|acknowledged|resolved|all
issueRoutes.get("/", superAdminOnly, route(async (req, res) => res.json(await officeIssues({ kind: req.query.kind, status: req.query.status, kitchenId: kitchenId(req) }))));

const tell = (godownId, issue) => {
  io.to(String(godownId)).emit("issue_updated", { id: issue._id, status: issue.status });
  notifyKitchen(godownId, "issues");
};

// "Tell them on WhatsApp": recorded first (who and when), then the page opens WhatsApp. A kitchen for its own issue; the super admin for any.
issueRoutes.post("/:id/whatsapp", authorize(["user", "super_admin"]), route(async (req, res) => res.json(await recordWhatsapp({ id: req.params.id, body: req.body, actor: req.user }))));

issueRoutes.post("/:id/acknowledge", superAdminOnly, route(async (req, res) => {
  const { issue, godownId } = await acknowledgeIssue({ id: req.params.id, actor: req.user });
  tell(godownId, issue);
  return res.json(issue);
}));

issueRoutes.post("/:id/answer", superAdminOnly, route(async (req, res) => {
  const { issue, godownId } = await answerIssue({ id: req.params.id, body: req.body, actor: req.user });
  tell(godownId, issue);
  return res.json(issue);
}));

