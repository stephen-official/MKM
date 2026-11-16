import express from "express";
import { authorize } from "../middleware/auth.js";
import { asyncRoute } from "../shared/httpErrors.js";
import { listTransactions } from "../modules/transactions/transactionService.js";

// Admin Transactions page: every usage record, purchase and transfer in a period (?from&to, business dates).
export const transactionRoutes = express.Router();

transactionRoutes.get("/", authorize(["admin"]), asyncRoute(async (req, res) => {
  const { rows, period, truncated } = await listTransactions({ from: req.query.from, to: req.query.to }, { kitchenId: req.kitchenScope?.all === false ? req.kitchenScope.id : null }); // a super admin viewing as one kitchen
  res.json({ data: rows, meta: { period, truncated } });
}));
