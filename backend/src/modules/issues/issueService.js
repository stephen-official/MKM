import mongoose from "mongoose";
import { Counter } from "../../models/CounterModel.js";
import { StockItem } from "../../models/InventoryModels.js";
import { Issue, ISSUE_KINDS } from "../../models/IssueModel.js";
import { User } from "../../models/User.js";
import { OFFICE_SETTING_ID, OfficeSetting } from "../../models/OfficeSettingModel.js";
import { isKitchenRole } from "../../utils/roles.js";
import { normalizePhone } from "../../utils/phone.js";
import { fail } from "../../shared/httpErrors.js";
import { parseAnswer, parseIssueInput } from "./issueRules.js";

/* Issues: damaged stock, messages and equipment repairs a kitchen raises, answered by the office. Super admin side and
   kitchen side share one shape. No stock is touched here. */

const WAITING = ["open", "acknowledged"];
const populated = (query) => query
  .populate("godownId", "name")
  .populate({ path: "items.stockItemId", select: "name unitId", populate: { path: "unitId", select: "symbol" } });

const sentStep = (row, side, stage) => {
  const step = (row.whatsapp || []).find((entry) => entry.side === side && entry.stage === stage);
  return step ? { by: step.byName, at: step.at } : null;
};

/** One issue as the screens read it (admin and kitchen see the same). `raisedByPhone` is only there when the office list loaded the person. */
export const presentIssue = (row) => ({
  raisedByPhone: row.raisedBy?.phone || "",
  sent: { kitchenRaised: sentStep(row, "kitchen", "raised"), officeRaised: sentStep(row, "office", "raised"), officeAnswered: sentStep(row, "office", "answered") },
  _id: row._id,
  number: row.number,
  kind: row.kind,
  category: row.category,
  kitchen: row.godownId ? { _id: row.godownId._id || row.godownId, name: row.godownId.name || "" } : null,
  raisedBy: row.raisedByName || "",
  note: row.note,
  photoUrl: row.photoUrl || "",
  items: (row.items || []).map((line) => ({ stockItemId: line.stockItemId?._id || line.stockItemId, name: line.stockItemId?.name || "", unit: line.stockItemId?.unitId?.symbol || "", qtyBaseUnit: line.qtyBaseUnit })),
  equipmentName: row.equipmentName || "",
  status: row.status,
  acknowledged: row.acknowledgedAt ? { by: row.acknowledgedByName, at: row.acknowledgedAt } : null,
  answer: row.status === "resolved" ? { text: row.answer, by: row.resolvedByName, at: row.resolvedAt } : null,
  trail: (row.trail || []).map((step) => ({ at: step.at, by: step.byName, action: step.action, note: step.note })),
  createdAt: row.createdAt,
});

const nextNumber = async () => (await Counter.findOneAndUpdate({ _id: "issue" }, { $inc: { seq: 1 } }, { new: true, upsert: true })).seq;

/** A kitchen user raises an issue for their own kitchen. */
export const raiseIssue = async ({ body, actor }) => {
  const input = parseIssueInput(body);
  if (!actor.godownId) throw fail(403, "Only kitchen accounts can raise an issue.", "KITCHEN_ONLY");
  if (input.items.length) {
    const found = await StockItem.countDocuments({ _id: { $in: input.items.map((line) => line.stockItemId) } });
    if (found !== input.items.length) throw fail(400, "One of the items is not valid.", "INVALID_ITEM");
  }
  const user = await User.findById(actor.sub).select("name email").lean();
  const name = user?.name || user?.email || "";
  const now = new Date();
  const created = await Issue.create({
    ...input, number: await nextNumber(), godownId: actor.godownId, raisedBy: actor.sub, raisedByName: name,
    trail: [{ at: now, by: actor.sub, byName: name, action: "raised", note: "" }],
  });
  return presentIssue(await populated(Issue.findById(created._id)).lean());
};

/** This kitchen's own issues, newest first. */
export const kitchenIssues = async ({ godownId }) =>
  (await populated(Issue.find({ godownId }).sort({ createdAt: -1 }).limit(100)).lean()).map(presentIssue);

/** The office's list. `status` is open, acknowledged, resolved, waiting (open + acknowledged) or all; `kitchenId` narrows to one kitchen. */
export const officeIssues = async ({ kind, status, kitchenId }) => {
  const filter = {};
  if (ISSUE_KINDS.includes(kind)) filter.kind = kind;
  if (status === "waiting") filter.status = { $in: WAITING };
  else if (["open", "acknowledged", "resolved"].includes(status)) filter.status = status;
  if (kitchenId) filter.godownId = kitchenId;
  return (await populated(Issue.find(filter).sort({ createdAt: -1 }).limit(200).populate("raisedBy", "phone")).lean()).map(presentIssue);
};

/** How many issues are waiting for the office, per kind, and how long the oldest has waited (for tab counts and the alert strip). */
export const waitingCounts = async ({ kitchenId }) => {
  const match = { status: { $in: WAITING }, ...(kitchenId ? { godownId: new mongoose.Types.ObjectId(String(kitchenId)) } : {}) };
  const rows = await Issue.aggregate([{ $match: match }, { $group: { _id: "$kind", count: { $sum: 1 }, oldest: { $min: "$createdAt" } } }]);
  const counts = Object.fromEntries(ISSUE_KINDS.map((kind) => [kind, rows.find((row) => row._id === kind)?.count || 0]));
  const oldest = rows.map((row) => row.oldest).sort((a, b) => a - b)[0] || null;
  return { counts, waiting: Object.values(counts).reduce((sum, n) => sum + n, 0), oldestWaitingAt: oldest };
};

const assertExists = async (id) => {
  if (!mongoose.isValidObjectId(id) || !(await Issue.exists({ _id: id }))) throw fail(404, "Issue not found.", "NOT_FOUND");
};

const nameOf = async (actor) => {
  const user = await User.findById(actor.sub).select("name email").lean();
  return user?.name || user?.email || "";
};

/** "Mark as being looked at": only from open, so two admins do not both start it. */
export const acknowledgeIssue = async ({ id, actor }) => {
  await assertExists(id);
  const name = await nameOf(actor);
  const now = new Date();
  const saved = await Issue.findOneAndUpdate(
    { _id: id, status: "open" },
    { $set: { status: "acknowledged", acknowledgedBy: actor.sub, acknowledgedByName: name, acknowledgedAt: now }, $push: { trail: { at: now, by: actor.sub, byName: name, action: "acknowledged", note: "" } } },
    { new: true },
  );
  if (!saved) {
    const current = await Issue.findById(id).select("status acknowledgedByName").lean();
    throw fail(409, current.status === "resolved" ? "This issue was already answered." : `${current.acknowledgedByName || "Someone"} is already looking at this.`, current.status === "resolved" ? "ALREADY_RESOLVED" : "ALREADY_ACKNOWLEDGED");
  }
  return { issue: presentIssue(await populated(Issue.findById(id)).lean()), godownId: saved.godownId };
};

/** "Answer and close": from open or being looked at; the answer is saved with the admin's name and the issue is resolved. */
export const answerIssue = async ({ id, body, actor }) => {
  await assertExists(id);
  const answer = parseAnswer(body);
  const name = await nameOf(actor);
  const now = new Date();
  const saved = await Issue.findOneAndUpdate(
    { _id: id, status: { $in: WAITING } },
    { $set: { status: "resolved", answer, resolvedBy: actor.sub, resolvedByName: name, resolvedAt: now }, $push: { trail: { at: now, by: actor.sub, byName: name, action: "answered", note: answer } } },
    { new: true },
  );
  if (!saved) throw fail(409, "This issue was already answered.", "ALREADY_RESOLVED");
  return { issue: presentIssue(await populated(Issue.findById(id)).lean()), godownId: saved.godownId };
};

/**
 * The office's WhatsApp number, as "+91…" or "" when none is set (kitchens read it to message the office). Admins also get the
 * delivery address the supplier sheets use; kitchens get the number only.
 */
export const readOfficeContact = async ({ admin = false } = {}) => {
  const doc = await OfficeSetting.findById(OFFICE_SETTING_ID).lean();
  return admin ? { whatsapp: doc?.whatsapp || "", deliveryAddress: doc?.deliveryAddress || "" } : { whatsapp: doc?.whatsapp || "" };
};

/** A super admin sets (or clears) the office number and/or the delivery address; a field left out stays as it is. */
export const writeOfficeContact = async ({ body, actor }) => {
  const set = { updatedBy: actor.sub };
  if (body?.whatsapp !== undefined) {
    const whatsapp = normalizePhone(body.whatsapp);
    if (whatsapp === null) throw fail(400, "Enter a WhatsApp number, e.g. 98765 43210 (or +country code and number).", "INVALID_PHONE");
    set.whatsapp = whatsapp;
  }
  if (body?.deliveryAddress !== undefined) {
    const address = String(body.deliveryAddress ?? "").trim();
    if (address.length > 300) throw fail(400, "Keep the delivery address under 300 characters.", "INVALID_INPUT");
    set.deliveryAddress = address;
  }
  const doc = await OfficeSetting.findOneAndUpdate({ _id: OFFICE_SETTING_ID }, { $set: set }, { upsert: true, new: true }).lean();
  return { whatsapp: doc.whatsapp || "", deliveryAddress: doc.deliveryAddress || "" };
};

/**
 * Records that someone is about to tell the other side on WhatsApp, so the button can read "Sent ✓ by … · time" for everyone.
 * A kitchen may tell the office about its own issue (stage "raised"). The super admin tells the kitchen: "raised" while it
 * is still waiting, "answered" once it is resolved. One record per side and stage; a second tap changes nothing.
 */
export const recordWhatsapp = async ({ id, body, actor }) => {
  await assertExists(id);
  const kitchenSide = isKitchenRole(actor.role);
  const side = kitchenSide ? "kitchen" : "office";
  const stage = String(body?.stage || "raised");
  if (!["raised", "answered"].includes(stage) || (kitchenSide && stage !== "raised")) throw fail(400, "That message is not available.", "INVALID_STAGE");
  const issue = await Issue.findById(id).select("godownId status").lean();
  if (kitchenSide && String(issue.godownId) !== String(actor.godownId)) throw fail(404, "Issue not found.", "NOT_FOUND");
  if (stage === "answered" && issue.status !== "resolved") throw fail(409, "Answer the issue first.", "NOT_ANSWERED");
  if (stage === "raised" && issue.status === "resolved") throw fail(409, "This issue is already answered. Send the answer instead.", "ALREADY_RESOLVED");
  const name = await nameOf(actor);
  await Issue.updateOne(
    { _id: id, whatsapp: { $not: { $elemMatch: { side, stage } } } },
    { $push: { whatsapp: { side, stage, by: actor.sub, byName: name, at: new Date() } } },
  );
  return presentIssue(await populated(Issue.findById(id)).lean());
};
