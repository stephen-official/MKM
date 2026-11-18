import { asyncRoute, legacyErrorPolicy } from "../shared/httpErrors.js";
import express from "express";
import { authorize } from "../middleware/auth.js";
import { kitchenFilter } from "../middleware/kitchenScope.js";
import { getDistributionDetails, listDistributionLeftovers, listDistributionLogs } from "../modules/distributions/distributionService.js";

export const distributionRoutes = express.Router();
const adminOnly = authorize(["admin"]);

distributionRoutes.get("/distributions/logs", adminOnly, asyncRoute(async (req, res) => {
   res.json(await listDistributionLogs(kitchenFilter(req, "allocations.godownId")));
}, legacyErrorPolicy({ status: 500, field: "message", message: "Fetch logs failed", includeError: true })));

distributionRoutes.get("/distributions/:id/details", adminOnly, asyncRoute(async (req, res) => {

    const details = await getDistributionDetails(req.params.id);
    if (!details) return res.status(404).json({ message: "Log not found" });
    res.json(details);

}, legacyErrorPolicy({ status: 500, field: "message", message: "Failed to fetch details", includeError: true })));

distributionRoutes.get("/distributions/leftovers", adminOnly, asyncRoute(async (_req, res) => {
   res.json(await listDistributionLeftovers());
}, legacyErrorPolicy({ status: 500, field: "message", message: "Fetch leftovers failed", includeError: true })));
