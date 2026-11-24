import express from "express";
import { authorize } from "../middleware/auth.js";
import { asyncRoute, typedErrorPolicy } from "../shared/httpErrors.js";
import { contentDisposition, parseTablePdfRequest, renderTablePdf, tablePdfFileName } from "../exports/tablePdf.js";
import { readDeliverTo } from "../exports/deliverTo.js";

export const exportRoutes = express.Router();

const policy = typedErrorPolicy({ isPublic: () => false, publicCodeFallback: null, fallbackCode: "INTERNAL_ERROR", fallbackMessage: "The PDF could not be made." });

// The page describes the table it is showing; we only draw it, with the saved delivery address on top. Nothing is written.
exportRoutes.post("/table-pdf", authorize(["admin"]), asyncRoute(async (req, res) => {
  const parsed = parseTablePdfRequest(req.body);
  if (parsed.error) return res.status(400).json(parsed.error);
  const pdf = await renderTablePdf({ ...parsed, deliverTo: await readDeliverTo() });
  res.set({ "Content-Type": "application/pdf", "Content-Disposition": contentDisposition(tablePdfFileName(parsed.title)), "Cache-Control": "no-store" });
  return res.send(pdf);
}, policy));
