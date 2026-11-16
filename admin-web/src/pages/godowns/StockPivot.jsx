import { Badge, Button, DataTable } from "../../components/ui/index.jsx";
import { stockQuantityLabel } from "../procurementPackaging.js";
import { expiryKey } from "../store/storeStock.js";
import { rowStatus } from "./levels.js";

// One badge per cell, worst first (the same words as the list view).
const STATUS = {
  archived: { label: "Archived", variant: "neutral" }, expired: { label: "Expired", variant: "alert" }, out: { label: "Out", variant: "alert" },
  low: { label: "Low", variant: "warn" }, expiring: { label: "Use first", variant: "warn" }, ok: { label: "OK", variant: "success" }
};

/** Stock › Levels under "All kitchens": a column per kitchen (central store first) and the combined amount. Read-only. */
export function StockPivot({ products, kitchens, expiry, onAdjust, adjustLabel = "Adjust", onHistory }) {
  return (
    <DataTable className="table--compact levels-pivot">
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">Product</th>
          {kitchens.map((kitchen) => <th key={kitchen._id} scope="col">{kitchen.name}</th>)}
          <th scope="col">Combined</th>
          <th scope="col"><span className="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {products.map((entry, index) => {
          const unit = entry.product?.unitId?.symbol || "";
          return (
            <tr key={entry.id}>
              <td>{index + 1}</td>
              <td><strong>{entry.name}</strong><div className="page-subtitle">{entry.group}</div></td>
              {kitchens.map((kitchen) => {
                const cell = entry.cells.get(String(kitchen._id));
                if (!cell) return <td key={kitchen._id} className="levels-pivot__none">—</td>;
                const status = STATUS[rowStatus(cell, expiry.get(expiryKey(cell)))];
                return (
                  <td key={kitchen._id}>
                    <div>{stockQuantityLabel(cell.qtyBaseUnit, cell.stockItemId, unit)}</div>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </td>
                );
              })}
              <td><strong>{stockQuantityLabel(entry.total, entry.product, unit)}</strong></td>
              <td>
                <div className="row-actions">
                  {onAdjust && <Button size="sm" variant="ghost" onClick={() => onAdjust(entry)}>{adjustLabel}</Button>}
                  <Button size="sm" variant="ghost" onClick={() => onHistory(entry)}>History</Button>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </DataTable>
  );
}
