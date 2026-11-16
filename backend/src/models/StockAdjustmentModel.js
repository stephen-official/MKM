import mongoose from "mongoose";

// One manual correction of a kitchen's quantity (stocktake, spoilage, a miscount). Signed: + adds stock, - removes it.
// Never edited or deleted; the Product Ledger reads these as ADJUSTMENT rows.
const stockAdjustmentSchema = new mongoose.Schema({
  godownId: { type: mongoose.Schema.Types.ObjectId, ref: "Godown", required: true },
  stockItemId: { type: mongoose.Schema.Types.ObjectId, ref: "StockItem", required: true },
  stockRecordId: { type: mongoose.Schema.Types.ObjectId, ref: "GodownStock", required: true },
  changeBaseUnit: { type: Number, required: true },
  qtyBeforeBaseUnit: { type: Number, required: true },
  qtyAfterBaseUnit: { type: Number, required: true },
  reason: { type: String, trim: true, required: true },
  // A + change makes one new batch; a - change lists the batches it took from.
  batchId: { type: mongoose.Schema.Types.ObjectId, ref: "StockBatch", default: null },
  allocations: [{ _id: false, batchId: mongoose.Schema.Types.ObjectId, qtyBaseUnit: Number, unitPrice: { type: Number, default: null } }],
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true });

stockAdjustmentSchema.index({ godownId: 1, stockItemId: 1, createdAt: 1 });

export const StockAdjustment = mongoose.model("StockAdjustment", stockAdjustmentSchema);
