import { useEffect, useMemo, useState } from "react";
import { api } from "../../api.js";
import { Modal, EmptyState, ErrorState, Field, LoadingState, DataTable } from "../../components/ui/index.jsx";
import TableExport from "../../components/TableExport.jsx";
import { formatDateTime } from "../../businessTime.js";
import { historyLine } from "./adjust.js";

const qty = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });

/* Stock › Levels › History: every movement of one product in one kitchen (received, used, transferred, adjusted), newest
   first, with the stock after each. It is the Product Ledger for that kitchen and product. Under "All kitchens" the
   kitchen is asked for first. */
export function HistoryDialog({ product, options, fixedKitchenId = "", onClose }) {
  const [kitchenId, setKitchenId] = useState(fixedKitchenId);
  const [state, setState] = useState({ loading: Boolean(fixedKitchenId), error: "", ledger: null });
  const [tries, setTries] = useState(0);
  const unit = product?.unitId?.symbol || "";
  const kitchen = options.find((option) => String(option.godownId?._id || option.godownId) === String(kitchenId))?.godownId?.name || "";

  useEffect(() => {
    if (!kitchenId) return undefined;
    let current = true;
    api.get(`/product-ledger/${product._id}`, { params: { godownId: kitchenId } })
      .then((res) => { if (current) setState({ loading: false, error: "", ledger: res.data }); })
      .catch((error) => { if (current) setState({ loading: false, error: error?.response?.data?.message || error?.response?.data?.error || "Could not load the history.", ledger: null }); });
    return () => { current = false; };
  }, [kitchenId, product._id, tries]);

  const lines = useMemo(() => (state.ledger?.ledger || []).map(historyLine).reverse(), [state.ledger]);
  const columns = [
    { label: "When", value: (line) => (line.when ? formatDateTime(line.when) : "") },
    { label: "Change", type: "number", value: (line) => line.change },
    { label: "What happened", value: (line) => line.kind },
    { label: "Note", value: (line) => line.note },
    { label: `Stock after${unit ? ` (${unit})` : ""}`, type: "number", value: (line) => line.balance }
  ];

  return (
    <Modal title={`History · ${product?.name || "Product"}`} onClose={onClose} wide closeButton="right">
      {!fixedKitchenId && (
        <Field label="Kitchen">
          <select value={kitchenId} onChange={(e) => { setKitchenId(e.target.value); setState({ loading: Boolean(e.target.value), error: "", ledger: null }); }}>
            <option value="">Choose kitchen</option>
            {options.map((option) => <option key={option._id} value={option.godownId?._id || option.godownId}>{option.godownId?.name || "Kitchen"}</option>)}
          </select>
        </Field>
      )}
      {kitchenId && state.loading && <LoadingState label="Loading history…" />}
      {kitchenId && !state.loading && state.error && <ErrorState message={state.error} onRetry={() => { setState({ loading: true, error: "", ledger: null }); setTries((n) => n + 1); }} />}
      {state.ledger && !state.error && (
        <>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, margin: "8px 0" }}>
            <span className="page-subtitle">{kitchen} · now {qty(state.ledger.currentStock)} {unit}</span>
            <TableExport name={`${product.name} history`} columns={columns} rows={lines} disabled={lines.length === 0} filters={[{ label: "Kitchen", value: kitchen }]} />
          </div>
          {lines.length === 0 ? <EmptyState title="Nothing recorded yet" /> : (
            <DataTable className="table--compact">
              <thead><tr><th scope="col">When</th><th scope="col">Change</th><th scope="col">What happened</th><th scope="col">Note</th><th scope="col">Stock after</th></tr></thead>
              <tbody>
                {lines.slice(0, 200).map((line, index) => (
                  <tr key={`${line.when}-${index}`}>
                    <td>{line.when ? formatDateTime(line.when) : "—"}</td>
                    <td className={line.change >= 0 ? "history-up" : "history-down"}>{line.change >= 0 ? "+" : "−"}{qty(Math.abs(line.change))}</td>
                    <td>{line.kind}</td>
                    <td>{line.note || "—"}</td>
                    <td>{qty(line.balance)} {unit}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
          {lines.length > 200 && <p className="page-subtitle">Showing the latest 200 of {lines.length}. Export has them all.</p>}
        </>
      )}
    </Modal>
  );
}
