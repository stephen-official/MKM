import { ActivityLog } from "../../models/ActivityLogModel.js";
import { UserAdminAudit } from "../../models/AdminAuditModels.js";
import { FeatureFlagAudit } from "../../models/FeatureModels.js";
import { CollaborativePurchaseOrder } from "../../models/CollaborativePurchaseOrderModel.js";
import { Issue } from "../../models/IssueModel.js";
import { StockAdjustment } from "../../models/StockAdjustmentModel.js";
import { OpeningBalance } from "../../models/OpeningBalanceModel.js";
import { UsageCorrection } from "../../models/UsageCorrectionModel.js";
import { Transfer } from "../../models/FlowModels.js";
import { Godown, StockItem } from "../../models/InventoryModels.js";
import { User } from "../../models/User.js";
import { windowFor } from "../../executive/params.js";
import { parsePeriod } from "../transactions/transactionRules.js";
import { adjustmentSummary, correctionSummary, featureAuditSummary, issueStepSummary, openingBalanceSummary, orderEventSummary, transferSummary, userAuditSummary } from "./activityText.js";

/* The activity log page's reader: the central log (activityLogger) plus every record that already tells its own story
   (user audit, feature switches, order histories, issue trails, stock adjustments, opening balances, correction decisions,
   transfers), merged into one newest-first list of plain sentences for a period. Read-only. */

const CAP = 3000; // per source; a year of every kitchen stays well under it
const idOf = (value) => (value ? String(value) : null);
const ids = (...lists) => [...new Set(lists.flat().filter(Boolean).map(String))];

export const listActivity = async (query, { kitchenId = null } = {}) => {
  const { from, to } = parsePeriod(query);
  const { start, end } = windowFor(from, to);
  const inWindow = { $gte: start, $lt: end };

  const [logs, audits, flags, orderEvents, issues, adjustments, openings, corrections, transfers] = await Promise.all([
    ActivityLog.find({ at: inWindow }).sort({ at: -1 }).limit(CAP).lean(),
    UserAdminAudit.find({ at: inWindow }).sort({ at: -1 }).limit(CAP).lean(),
    FeatureFlagAudit.find({ at: inWindow }).sort({ at: -1 }).limit(CAP).lean(),
    CollaborativePurchaseOrder.aggregate([
      { $match: { "events.at": inWindow } }, { $unwind: "$events" }, { $match: { "events.at": inWindow } },
      { $project: { orderNo: 1, event: "$events" } }, { $limit: CAP },
    ]),
    Issue.find({ "trail.at": inWindow }).limit(CAP).lean(),
    StockAdjustment.find({ createdAt: inWindow }).limit(CAP).lean(),
    OpeningBalance.find({ createdAt: inWindow }).limit(CAP).lean(),
    UsageCorrection.find({ decidedAt: inWindow }).limit(CAP).lean(),
    Transfer.find({ $or: [{ createdAt: inWindow }, { acceptedAt: inWindow }, { rejectedAt: inWindow }] }).limit(CAP).lean(),
  ]);

  const userIds = ids(logs.map((l) => l.actorId), audits.flatMap((a) => [a.actorId, a.targetUserId]), flags.map((f) => f.actorId),
    orderEvents.map((o) => o.event.actorId), issues.flatMap((i) => i.trail.map((t) => t.by)), adjustments.map((a) => a.createdBy), openings.map((o) => o.createdBy),
    corrections.map((c) => c.decidedBy), transfers.flatMap((t) => [t.createdBy, t.acceptedBy, t.rejectedBy]), flags.filter((f) => f.scope === "user").map((f) => f.targetId));
  const godownIds = ids(logs.map((l) => l.kitchenId), orderEvents.map((o) => o.event.godownId), issues.map((i) => i.godownId), adjustments.map((a) => a.godownId),
    openings.map((o) => o.godownId), corrections.map((c) => c.godownId), transfers.flatMap((t) => [t.fromGodownId, t.toGodownId]), flags.filter((f) => f.scope === "kitchen").map((f) => f.targetId));
  const productIds = ids(adjustments.map((a) => a.stockItemId), openings.map((o) => o.stockItemId));
  const [users, godowns, products] = await Promise.all([
    User.find({ _id: { $in: userIds } }).select("name email role").lean(),
    Godown.find({ _id: { $in: godownIds } }).select("name").lean(),
    StockItem.find({ _id: { $in: productIds } }).select("name unitId").populate("unitId", "symbol").lean(),
  ]);
  const userBy = new Map(users.map((u) => [String(u._id), u]));
  const godownBy = new Map(godowns.map((g) => [String(g._id), g.name]));
  const productBy = new Map(products.map((p) => [String(p._id), { name: p.name, unit: p.unitId?.symbol || "" }]));
  const who = (id, fallbackName = "") => { const u = userBy.get(String(id)); return { name: u?.name || u?.email || fallbackName || "System", role: u?.role || "" }; };
  const kitchen = (id) => (id ? { id: String(id), name: godownBy.get(String(id)) || "Removed kitchen" } : null);

  const rows = [];
  const add = (source, id, at, area, by, summary, kitchenRef = null) => rows.push({ id: `${source}:${id}`, at, area, source, who: by, summary, kitchen: kitchenRef });

  logs.forEach((l) => add("log", l._id, l.at, l.area, { name: l.actorName || who(l.actorId).name, role: l.actorRole, actingFor: kitchen(l.actingForKitchenId)?.name || null }, l.summary, kitchen(l.kitchenId)));
  audits.forEach((a) => add("user", a._id, a.at, "users", who(a.actorId, a.actorEmail), userAuditSummary(a, userBy.get(String(a.targetUserId))?.name)));
  flags.forEach((f) => add("feature", f._id, f.at, "features", { name: f.actorName || who(f.actorId).name, role: who(f.actorId).role },
    featureAuditSummary(f, f.scope === "kitchen" ? godownBy.get(String(f.targetId)) : f.scope === "user" ? userBy.get(String(f.targetId))?.name : null), f.scope === "kitchen" ? kitchen(f.targetId) : null));
  orderEvents.forEach(({ _id, orderNo, event }) => add("order", `${_id}:${event.at.getTime()}:${event.action}:${idOf(event.godownId)}`, event.at, "orders",
    event.actorRole === "system" ? { name: "System", role: "" } : who(event.actorId), orderEventSummary({ ...event, kitchen: godownBy.get(String(event.godownId)) || "" }, orderNo), kitchen(event.godownId)));
  issues.forEach((i) => i.trail.filter((t) => t.at >= start && t.at < end).forEach((t) => add("issue", `${i._id}:${t.action}`, t.at, "issues", who(t.by, t.byName),
    issueStepSummary(t, { ...i, kitchenName: godownBy.get(String(i.godownId)) }), kitchen(i.godownId))));
  adjustments.forEach((a) => add("adjustment", a._id, a.createdAt, "stock", who(a.createdBy), adjustmentSummary(a, productBy.get(String(a.stockItemId)), godownBy.get(String(a.godownId))), kitchen(a.godownId)));
  openings.forEach((o) => add("opening", o._id, o.createdAt, "stock", who(o.createdBy), openingBalanceSummary(o, productBy.get(String(o.stockItemId)), godownBy.get(String(o.godownId))), kitchen(o.godownId)));
  corrections.forEach((c) => add("correction", c._id, c.decidedAt, "usage", who(c.decidedBy), correctionSummary(c, godownBy.get(String(c.godownId))), kitchen(c.godownId)));
  transfers.forEach((t) => {
    const from = godownBy.get(String(t.fromGodownId)) || "a kitchen";
    const to = godownBy.get(String(t.toGodownId)) || "a kitchen";
    const count = (t.items || []).length;
    // A transfer touches both kitchens; the line is filed under the one that received it (or will receive it).
    if (t.createdAt >= start && t.createdAt < end) add("transfer", `${t._id}:posted`, t.createdAt, "transfers", who(t.createdBy), transferSummary("posted", from, to, count), kitchen(t.fromGodownId));
    if (t.acceptedAt && t.acceptedAt >= start && t.acceptedAt < end) add("transfer", `${t._id}:accepted`, t.acceptedAt, "transfers", who(t.acceptedBy), transferSummary("accepted", from, to, count), kitchen(t.toGodownId));
    if (t.rejectedAt && t.rejectedAt >= start && t.rejectedAt < end) add("transfer", `${t._id}:rejected`, t.rejectedAt, "transfers", who(t.rejectedBy), transferSummary("rejected", from, to, count), kitchen(t.toGodownId));
  });

  const scoped = kitchenId ? rows.filter((row) => row.kitchen?.id === String(kitchenId)) : rows;
  scoped.sort((a, b) => new Date(b.at) - new Date(a.at) || (a.id < b.id ? 1 : -1));
  const truncated = [logs, audits, flags, orderEvents, issues, adjustments, openings, corrections, transfers].some((list) => list.length >= CAP);
  return { rows: scoped, period: { from, to }, truncated };
};
