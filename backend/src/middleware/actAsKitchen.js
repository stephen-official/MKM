import mongoose from "mongoose";
import { Godown } from "../models/InventoryModels.js";
import { classifyRoute } from "../features/registry.js";
import { ROLES, isSuperAdmin } from "../utils/roles.js";

/* "Act as kitchen": a super admin does a kitchen's own job for it (receive a delivery, record usage, ask for supplies,
   transfers...), to stand in when staff are away or got it wrong. Decided here and nowhere else:
   - only a super admin, only on a kitchen-only route, and only with an X-Act-As-Kitchen header naming a real, active kitchen.
     Everyone else is untouched: the header is not even read.
   - the kitchen-only routes are the registry's side "kitchen" rules, so a new kitchen route is covered by classifying it.
     Usage corrections are left out: an admin edits usage directly, so asking itself for permission makes no sense.
   - the request then runs as that kitchen's own user: role "user", the kitchen's godown, but the admin's own id. The
     existing kitchen code (stock transactions, checks, live updates, price hiding) runs unchanged, and every record it
     writes names the admin as the doer and the kitchen as the owner. req.actingAs (and actingAs on req.user) say so for the
     code that wants to, e.g. an order's history, which then credits the admin side rather than the kitchen.
   - no kitchen named (or "all"): the request is left alone, so a super admin is turned away from a kitchen-only route
     exactly as before (403). The admin console asks "Which kitchen is this for?" itself before it sends the job.
   Mount it after authenticate and featureGate (the gate must see the real super admin, who is never switched off) and
   before kitchenPriceFilter (a kitchen never sees prices, and neither does an admin acting as one). */

export const ACT_AS_HEADER = "x-act-as-kitchen";

const isKitchenJob = (rule) => rule?.type === "feature" && rule.side === "kitchen" && !rule.path.startsWith("/api/usage-corrections");

export const actAsKitchen = async (req, res, next) => {
  if (!isSuperAdmin(req.user?.role)) return next();
  if (!isKitchenJob(classifyRoute(req.method, `${req.baseUrl}${req.path}`))) return next();
  const wanted = String(req.headers?.[ACT_AS_HEADER] ?? "").trim();
  if (!wanted || wanted.toLowerCase() === "all") return next();
  const known = mongoose.isValidObjectId(wanted) && await Godown.exists({ _id: wanted, active: { $ne: false } });
  if (!known) return res.status(400).json({ code: "UNKNOWN_KITCHEN", message: "That kitchen does not exist any more, or is switched off." });
  req.actingAs = { adminId: req.user.sub, kitchenId: wanted };
  req.user = { sub: req.user.sub, role: ROLES.USER, godownId: wanted, actingAs: true };
  return next();
};
