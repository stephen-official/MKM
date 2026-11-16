import express from "express";
import { authorize } from "../middleware/auth.js";
import { asyncRoute } from "../shared/httpErrors.js";
import { listActivity } from "../modules/activity/activityReader.js";

// The activity log page: what changed, by whom, in a period (?from&to, business dates). Super admin only. Read-only.
export const activityRoutes = express.Router();

activityRoutes.get("/", authorize(["super_admin"]), asyncRoute(async (req, res) => {
  const { rows, period, truncated } = await listActivity({ from: req.query.from, to: req.query.to }, { kitchenId: req.kitchenScope?.all === false ? req.kitchenScope.id : null });
  res.json({ data: rows, meta: { period, truncated } });
}));
