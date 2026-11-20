import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "../../api.js";
import { BUSINESS_TZ } from "../../businessTime.js";
import { stockQuantityLabel } from "../procurementPackaging.js";
import { expiryKey } from "../store/storeStock.js";
import { daysLeftLabel, shelfUsedPercent } from "./expiring.js";
import { STATUS_TONE, lastMoves, rowStatus } from "./levels.js";
import { ShelfBar } from "./ShelfBar.jsx";
import { StockWord } from "./LevelParts.jsx";

/* What opens under a product on Stock › Levels when it is tapped (Anand, 2026-11-19): under "All kitchens" its stock in each
   kitchen; under one kitchen, when it last came in and was last used, and the batches still in stock. */

const STATUS = { archived: "Archived", expired: "Expired", out: "Out of stock", low: "Low", expiring: "Use first", ok: "In stock" };
const CONDITION = { good: ["Good", "green"], damaged: ["Damaged", "red"], partial_damage: ["Part damaged", "amber"], unchecked: ["Not checked", "grey"] };
const qty = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const day = (value) => (value ? new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: BUSINESS_TZ }) : "");
const None = ({ children = "—" }) => <span className="levels-none">{children}</span>;

/** All kitchens: one line per kitchen (central store first), the ones that do not hold the product say so. */
export function KitchenBreakdown({ entry, kitchens, expiry, valueOf }) {
  const unit = entry.product?.unitId?.symbol || "";
  return (
    <table className="levels-sub-table">
      <thead>
        <tr><th scope="col">Kitchen</th><th scope="col" className="levels-num">In stock</th><th scope="col">Status</th><th scope="col" className="levels-num">Low-stock level</th><th scope="col">Use first</th><th scope="col" className="levels-num">Value</th></tr>
      </thead>
      <tbody>
        {kitchens.map((kitchen) => {
          const cell = entry.cells.get(String(kitchen._id));
          if (!cell) return <tr key={kitchen._id}><td>{kitchen.name}</td><td className="levels-num"><None>Not held</None></td><td /><td /><td /><td /></tr>;
          const days = expiry.get(expiryKey(cell));
          const status = rowStatus(cell, days);
          const value = valueOf(cell);
          return (
            <tr key={kitchen._id}>
              <td>{kitchen.name}</td>
              <td className="levels-num">{stockQuantityLabel(cell.qtyBaseUnit, cell.stockItemId, unit)}</td>
              <td><StockWord tone={STATUS_TONE[status]}>{STATUS[status]}</StockWord></td>
              <td className="levels-num">{Number(cell.thresholdBaseUnit) > 0 ? `${qty(cell.thresholdBaseUnit)} ${unit}` : <None>Never flags</None>}</td>
              <td>{days === undefined ? <None /> : <StockWord tone={days < 0 ? "red" : days <= 7 ? "amber" : "grey"}>{daysLeftLabel(days)}</StockWord>}</td>
              <td className="levels-num">{value === undefined ? <None /> : money(value)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** One kitchen: last received and last used (from its product ledger), then the batches still holding stock. */
export function KitchenDetails({ row, batches }) {
  const unit = row.stockItemId?.unitId?.symbol || "";
  const productId = row.stockItemId?._id || row.stockItemId;
  const kitchenId = row.godownId?._id || row.godownId;
  const [moves, setMoves] = useState({ loading: true, error: false, received: null, used: null, opening: 0 });

  useEffect(() => {
    let current = true;
    api.get(`/product-ledger/${productId}`, { params: { godownId: kitchenId } })
      .then((res) => { if (current) setMoves({ loading: false, error: false, opening: Number(res.data?.openingStock) || 0, ...lastMoves(res.data?.ledger) }); })
      .catch(() => { if (current) setMoves({ loading: false, error: true, received: null, used: null, opening: 0 }); });
    return () => { current = false; };
  }, [productId, kitchenId]);

  const fact = (move, verb) => {
    if (moves.loading) return <span className="levels-none"><Loader2 size={13} className="animate-spin" aria-hidden="true" /> Loading…</span>;
    if (moves.error) return <None>Could not load. Open History.</None>;
    // Stock entered as an opening balance has no delivery behind it: say so rather than "nothing received".
    if (!move && verb === "received") return <None>{moves.opening > 0 ? `No delivery on record · started with ${qty(moves.opening)} ${unit}` : "No delivery on record"}</None>;
    if (!move) return <None>No use on record</None>;
    return <>{day(move.date)} · {qty(move.qty)} {unit}{move.transfer ? " (transfer)" : ""}</>;
  };

  return (
    <div className="levels-details">
      <dl className="levels-facts">
        <div><dt>Last received:</dt><dd>{fact(moves.received, "received")}</dd></div>
        <div><dt>Last used:</dt><dd>{fact(moves.used, "used")}</dd></div>
        <div><dt>Batches in stock:</dt><dd>{batches.length || <None>None</None>}</dd></div>
      </dl>
      {batches.length > 0 && (
        <table className="levels-sub-table">
          <thead>
            <tr><th scope="col">Received</th><th scope="col">Supplier</th><th scope="col">Expiry</th><th scope="col">Lot</th><th scope="col">Condition</th><th scope="col">Shelf life</th><th scope="col" className="levels-num">Remaining</th><th scope="col" className="levels-num">Price / unit</th></tr>
          </thead>
          <tbody>
            {batches.map((batch) => {
              const [condition, tone] = CONDITION[batch.condition] || CONDITION.unchecked;
              return (
                <tr key={batch._id}>
                  <td>{day(batch.receivedAt)}</td>
                  <td>{batch.supplierName || <None />}</td>
                  <td>{batch.expiryDate ? day(batch.expiryDate) : <None />}</td>
                  <td>{batch.lotNumber || <None />}</td>
                  <td><StockWord tone={tone}>{condition}</StockWord></td>
                  <td>{batch.expiryDate ? <ShelfBar percent={shelfUsedPercent(batch)} /> : <None />}</td>
                  <td className="levels-num">{qty(batch.remainingQtyBaseUnit)} {unit}</td>
                  <td className="levels-num">{batch.unitPrice == null ? <None>Unpriced</None> : money(batch.unitPrice)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
