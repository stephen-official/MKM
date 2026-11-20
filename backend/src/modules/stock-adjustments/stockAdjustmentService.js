import mongoose from "mongoose";
import { GodownStock } from "../../models/FlowModels.js";
import { Godown, StockItem } from "../../models/InventoryModels.js";
import { StockBatch } from "../../models/StockBatchModel.js";
import { OpeningBalance } from "../../models/OpeningBalanceModel.js";
import { StockAdjustment } from "../../models/StockAdjustmentModel.js";
import { pricesForKitchen } from "../../executive/valuation.js";
import { isValidPrice } from "../../catalog/completeness.js";
import { createStockBatch, deductFefo } from "../../stock/batchService.js";
import { parseOpeningDate } from "../../stock/openingDate.js";
import { fail } from "../../shared/httpErrors.js";

export const openingBalanceInput = (input) => {
  const { godownId, stockItemId, quantityBaseUnit, effectiveDate, reason } = input || {};
  const quantity = Number(quantityBaseUnit);
  const cleanReason = String(reason || "").trim();
  const effectiveAt = parseOpeningDate(String(effectiveDate || ""));
  if (!mongoose.isValidObjectId(godownId) || !mongoose.isValidObjectId(stockItemId)) throw fail(400, "Choose a valid kitchen and product");
  if (!Number.isFinite(quantity) || quantity <= 0) throw fail(400, "Opening quantity must be greater than zero");
  if (!effectiveAt) throw fail(400, "Effective date must be today or earlier");
  if (cleanReason.length < 3 || cleanReason.length > 500) throw fail(400, "Reason must be between 3 and 500 characters");
  return { godownId, stockItemId, quantity, cleanReason, effectiveAt };
};

/** Creates the stock row, batch and audit together inside the caller's transaction. */
export const recordOpeningBalance = async ({ input, actor, session }) => {
  const { godownId, stockItemId, quantity, cleanReason, effectiveAt } = input;
  // One operation at a time: MongoDB does not support parallel operations inside a transaction.
  const godown = await Godown.findOne({ _id: godownId, active: true }).session(session);
  const product = await StockItem.findOne({ _id: stockItemId, archived: { $ne: true } }).populate("unitId", "symbol").session(session);
  const stock = await GodownStock.findOne({ godownId, stockItemId }).session(session);
  const priorBatch = await StockBatch.exists({ godownId, stockItemId }).session(session);
  const priorOpening = await OpeningBalance.exists({ godownId, stockItemId }).session(session);
  if (!godown) throw fail(404, "Active kitchen not found");
  if (!product) throw fail(404, "Active product not found");
  if (!isValidPrice(product.pricePerUnit)) throw fail(409, "Set the product price before entering its opening balance");
  if (stock || priorBatch || priorOpening) throw fail(409, "This kitchen and product already has stock history; use a stock adjustment workflow instead");
  const [stockRecord] = await GodownStock.create([{
    godownId, stockItemId, qtyBaseUnit: quantity, thresholdBaseUnit: Number(product.defaultThreshold || 0),
  }], { session });
  const batch = await createStockBatch({
    godownId, stockItemId, quantity, unitPrice: product.pricePerUnit,
    sourceType: "opening_balance", receivedAt: effectiveAt, notes: cleanReason,
    condition: "good", createdBy: actor.sub, session,
  });
  const [openingBalance] = await OpeningBalance.create([{
    godownId, stockItemId, stockRecordId: stockRecord._id, batchId: batch._id,
    quantityBaseUnit: quantity, unitPrice: product.pricePerUnit,
    effectiveAt, reason: cleanReason, createdBy: actor.sub,
  }], { session });
  return { openingBalance, stock: stockRecord, batch };
};

export const changeStockThreshold = ({ stockRecordId, thresholdBaseUnit, session }) => GodownStock.findByIdAndUpdate(
  stockRecordId, { thresholdBaseUnit }, { new: true, session },
);

/** Removes the balance and empties its batches in the same transaction, keeping batch history. */
export const removeStockRecord = async ({ stockRecordId, session }) => {
  const deletedStock = await GodownStock.findByIdAndDelete(stockRecordId, { session });
  if (!deletedStock) return null;
  await StockBatch.updateMany(
    { godownId: deletedStock.godownId, stockItemId: deletedStock.stockItemId, remainingQtyBaseUnit: { $gt: 0 } },
    { $set: { remainingQtyBaseUnit: 0 } },
    { session },
  );
  return deletedStock;
};

/** Checks a manual quantity change: a kitchen, a product, a signed non-zero amount and a written reason. */
export const stockAdjustmentInput = (input) => {
  const { godownId, stockItemId, changeBaseUnit, reason } = input || {};
  const change = typeof changeBaseUnit === "number" || (typeof changeBaseUnit === "string" && changeBaseUnit.trim() !== "") ? Number(changeBaseUnit) : Number.NaN;
  const cleanReason = String(reason || "").trim();
  if (!mongoose.isValidObjectId(godownId) || !mongoose.isValidObjectId(stockItemId)) throw fail(400, "Choose a valid kitchen and product", "INVALID_INPUT");
  if (!Number.isFinite(change) || change === 0) throw fail(400, "Enter how much to add (like 12) or remove (like -3)", "INVALID_CHANGE");
  if (Math.abs(change) > 1e9) throw fail(400, "That quantity is too large", "INVALID_CHANGE");
  if (cleanReason.length < 3 || cleanReason.length > 500) throw fail(400, "Write a reason of 3 to 500 characters", "REASON_REQUIRED");
  return { godownId, stockItemId, change, cleanReason };
};

/**
 * Adds or removes stock with a reason, inside the caller's transaction. It only corrects a balance that already
 * exists: first stock goes in through an opening balance or a delivery, so its price and history are real.
 * A removal takes from the batches soonest-expiry first (what usage does); an addition becomes a new batch at the
 * product's price. The record keeps the quantity before and after for the ledger.
 */
export const adjustStock = async ({ input, actor, session }) => {
  const { godownId, stockItemId, change, cleanReason } = input;
  // One operation at a time: MongoDB does not support parallel operations inside a transaction.
  const godown = await Godown.findOne({ _id: godownId, active: true }).session(session);
  const product = await StockItem.findById(stockItemId).session(session);
  const stock = await GodownStock.findOne({ godownId, stockItemId }).session(session);
  if (!godown) throw fail(404, "Active kitchen not found", "KITCHEN_NOT_FOUND");
  if (!product) throw fail(404, "Product not found", "PRODUCT_NOT_FOUND");
  if (!stock) throw fail(409, "This kitchen has no stock record for this product yet. Record an opening balance first.", "NO_STOCK_RECORD");
  const before = Number(stock.qtyBaseUnit || 0);
  const after = Math.round((before + change) * 1e6) / 1e6;
  if (after < 0) throw fail(409, `Only ${before} in stock, so ${Math.abs(change)} cannot be removed.`, "INSUFFICIENT_STOCK");

  let batchId = null;
  let allocations = [];
  if (change > 0) {
    // The price this kitchen's stock is valued at, else the catalog price (what an opening balance uses).
    let unitPrice = null;
    try {
      unitPrice = (await pricesForKitchen(godownId, [stockItemId])).get(String(stockItemId))?.price ?? null;
    } catch (error) {
      console.error(`[adjustment] PRICE_LOOKUP_FAILED godown=${godownId}: ${error.message}`);
    }
    if (unitPrice == null && isValidPrice(product.pricePerUnit)) unitPrice = product.pricePerUnit;
    const batch = await createStockBatch({
      godownId, stockItemId, quantity: change, unitPrice, sourceType: "adjustment",
      notes: cleanReason, condition: "good", createdBy: actor.sub, session,
    });
    batchId = batch._id;
  } else {
    allocations = (await deductFefo({ godownId, stockItemId, quantity: -change, stock, session }))
      .map(({ batchId: id, qtyBaseUnit, unitPrice }) => ({ batchId: id, qtyBaseUnit, unitPrice }));
  }
  stock.qtyBaseUnit = after;
  await stock.save({ session });
  const [adjustment] = await StockAdjustment.create([{
    godownId, stockItemId, stockRecordId: stock._id, changeBaseUnit: change,
    qtyBeforeBaseUnit: before, qtyAfterBaseUnit: after, reason: cleanReason, batchId, allocations, createdBy: actor.sub,
  }], { session });
  return { adjustment, stock };
};

/** Product Ledger rows for one kitchen and product: every manual adjustment, + as qtyIn and - as qtyOut. */
const MAX_COUNT_ROWS = 2000;

/**
 * A stock count sheet (Stock › Levels › Import, Anand 2026-11-20): the counted amount of each kitchen's product and one reason.
 * Rows must be valid ids with a counted amount of 0 or more; a kitchen and product may appear once.
 */
export const stockCountInput = (input) => {
  const { counts, reason } = input || {};
  const cleanReason = String(reason || "").trim();
  if (cleanReason.length < 3 || cleanReason.length > 500) throw fail(400, "Write a reason of 3 to 500 characters", "REASON_REQUIRED");
  if (!Array.isArray(counts) || counts.length === 0) throw fail(400, "The sheet has no counted amounts", "NO_COUNTS");
  if (counts.length > MAX_COUNT_ROWS) throw fail(400, `A sheet can have at most ${MAX_COUNT_ROWS} rows`, "TOO_MANY_ROWS");
  const seen = new Set();
  const rows = counts.map((row, index) => {
    const { godownId, stockItemId, countedBaseUnit } = row || {};
    const counted = typeof countedBaseUnit === "number" || (typeof countedBaseUnit === "string" && countedBaseUnit.trim() !== "") ? Number(countedBaseUnit) : Number.NaN;
    if (!mongoose.isValidObjectId(godownId) || !mongoose.isValidObjectId(stockItemId)) throw fail(400, `Row ${index + 1}: choose a valid kitchen and product`, "INVALID_INPUT");
    if (!Number.isFinite(counted) || counted < 0 || counted > 1e9) throw fail(400, `Row ${index + 1}: the counted amount must be 0 or more`, "INVALID_COUNT");
    const key = `${godownId}:${stockItemId}`;
    if (seen.has(key)) throw fail(400, `Row ${index + 1}: this kitchen and product appear twice`, "DUPLICATE_ROW");
    seen.add(key);
    return { godownId: String(godownId), stockItemId: String(stockItemId), counted: Math.round(counted * 1e6) / 1e6 };
  });
  return { rows, cleanReason };
};

/**
 * Saves a stock count inside the caller's transaction: each counted amount is compared with the stock as it is now, and any
 * difference becomes an ordinary adjustment (adjustStock) with the sheet's reason. Rows that already match are left alone.
 * One failing row fails the whole sheet, named in the message.
 */
export const recordStockCount = async ({ input, actor, session }) => {
  const changed = [];
  let unchanged = 0;
  // One operation at a time: MongoDB does not support parallel operations inside a transaction.
  for (const row of input.rows) {
    const stock = await GodownStock.findOne({ godownId: row.godownId, stockItemId: row.stockItemId }).session(session);
    const product = await StockItem.findById(row.stockItemId).select("name").session(session).lean();
    const name = product?.name || "A product";
    if (!stock) throw fail(409, `${name}: this kitchen has no stock record for it yet. Record an opening balance first.`, "NO_STOCK_RECORD");
    const change = Math.round((row.counted - Number(stock.qtyBaseUnit || 0)) * 1e6) / 1e6;
    if (change === 0) { unchanged += 1; continue; }
    try {
      const { adjustment } = await adjustStock({ input: { godownId: row.godownId, stockItemId: row.stockItemId, change, cleanReason: input.cleanReason }, actor, session });
      changed.push({ godownId: row.godownId, stockItemId: row.stockItemId, before: adjustment.qtyBeforeBaseUnit, after: adjustment.qtyAfterBaseUnit });
    } catch (error) {
      if (error?.status) error.message = `${name}: ${error.message}`;
      throw error;
    }
  }
  return { changed, unchanged };
};

export const adjustmentMovements = async (godownId, productId) => {
  const rows = await StockAdjustment.find({ godownId, stockItemId: productId }).select("changeBaseUnit createdAt reason").lean();
  return rows.map((row) => ({
    date: row.createdAt, type: "ADJUSTMENT", reference: row.reason,
    qtyIn: Math.max(0, row.changeBaseUnit), qtyOut: Math.max(0, -row.changeBaseUnit),
    source: "adjustment", sourceId: row._id,
  }));
};
