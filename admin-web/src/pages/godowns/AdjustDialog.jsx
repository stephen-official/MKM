import { useRef, useState } from "react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { Badge, Button, Field, Modal } from "../../components/ui/index.jsx";
import { stockQuantityLabel } from "../procurementPackaging.js";
import { adjustErrors, adjustMessage, adjustPayload, levelError, newTotal } from "./adjust.js";

/* Stock › Levels › Adjust (super admin) or Manage (admin: only the low-stock level and removing a record). Add or take away stock with a written reason (a stocktake, spoilage, a miscount);
   every adjustment is saved with who did it and why, and shows in History. Also where a kitchen's low-stock level is set and
   where its stock record can be removed. `options` are the stock rows of this product, one per kitchen; `fixedKitchenId` is set
   when the page already shows one kitchen, otherwise the kitchen is asked for and never preselected, so stock cannot land
   on the wrong one. One Idempotency-Key per attempt, kept for a retry and replaced only after a refusal (as HungerHunt's Receive). */
export function AdjustDialog({ canAdjust = true, product, options, fixedKitchenId = "", onClose, onDone, onRemove }) {
  const { showToast } = useToast();
  const [kitchenId, setKitchenId] = useState(fixedKitchenId);
  const [change, setChange] = useState("");
  const [reason, setReason] = useState("");
  const [level, setLevel] = useState("");
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const key = useRef(null);

  const row = options.find((option) => String(option.godownId?._id || option.godownId) === String(kitchenId));
  const unit = product?.unitId?.symbol || "";
  const current = Number(row?.qtyBaseUnit || 0);
  const amount = Number(String(change).trim());
  const preview = row && String(change).trim() !== "" && Number.isFinite(amount) ? newTotal(current, amount) : null;

  const apply = async (event) => {
    event.preventDefault();
    if (busy) return;
    const found = adjustErrors({ kitchenId, change, reason }, current);
    setErrors(found);
    if (Object.keys(found).length) return;
    key.current ||= crypto.randomUUID();
    setBusy(true);
    try {
      await api.post("/procurement/stock-adjustments", adjustPayload({ kitchenId, stockItemId: product._id, change, reason }), { headers: { "Idempotency-Key": key.current } });
      key.current = null;
      showToast(`${product.name}: stock adjusted`, "success");
      onDone();
    } catch (error) {
      if (error?.response?.status >= 400 && error.response.status < 500) key.current = null;
      showToast(adjustMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const saveLevel = async () => {
    const problem = levelError(level);
    if (problem || String(level).trim() === "") { setErrors({ level: problem || "Enter the new level." }); return; }
    setBusy(true);
    try {
      await api.post(`/procurement/godown-stocks/${row._id}/threshold`, { thresholdBaseUnit: Number(String(level).trim()) });
      showToast("Low-stock level saved", "success");
      onDone();
    } catch (error) {
      showToast(adjustMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`${canAdjust ? "Adjust stock" : "Stock settings"} · ${product?.name || "Product"}`} onClose={() => !busy && onClose()} dismissible={!busy} closeButton="right" actions={(
      <>
        <Button variant="ghost" onClick={onClose} disabled={busy}>{canAdjust ? "Cancel" : "Close"}</Button>
        {canAdjust && <Button type="submit" form="adjust-form" disabled={busy || !row}>{busy ? "Saving…" : "Apply adjustment"}</Button>}
      </>
    )}>
      <form id="adjust-form" onSubmit={apply} noValidate style={{ display: "grid", gap: 14 }}>
        <Field label="Kitchen">
          {fixedKitchenId ? <strong>{row?.godownId?.name || "Kitchen"}</strong> : (
            <select value={kitchenId} onChange={(e) => { setKitchenId(e.target.value); setErrors({}); }} aria-invalid={Boolean(errors.kitchenId) || undefined}>
              <option value="">Choose kitchen</option>
              {options.map((option) => <option key={option._id} value={option.godownId?._id || option.godownId}>{option.godownId?.name || "Kitchen"}</option>)}
            </select>
          )}
          {errors.kitchenId && <span className="field__error" role="alert">{errors.kitchenId}</span>}
        </Field>
        {row && <p style={{ margin: 0, fontSize: 14 }}>Currently <Badge>{stockQuantityLabel(row.qtyBaseUnit, product, unit)}</Badge> in stock.</p>}
        {canAdjust && <>
        <Field label={`Add or take away${unit ? ` (${unit})` : ""}`}>
          <input type="number" step="any" inputMode="decimal" placeholder="-3 or 12" value={change} onChange={(e) => { setChange(e.target.value); setErrors((previous) => ({ ...previous, change: undefined })); }} aria-invalid={Boolean(errors.change) || undefined} />
          {errors.change && <span className="field__error" role="alert">{errors.change}</span>}
          {preview !== null && !errors.change && <span className="page-subtitle">New total: {stockQuantityLabel(Math.max(0, preview), product, unit)}</span>}
        </Field>
        <Field label="Reason">
          <textarea rows="2" maxLength="500" placeholder="For example: stocktake correction, spoiled in storage" value={reason} onChange={(e) => { setReason(e.target.value); setErrors((previous) => ({ ...previous, reason: undefined })); }} aria-invalid={Boolean(errors.reason) || undefined} />
          {errors.reason && <span className="field__error" role="alert">{errors.reason}</span>}
          <span className="page-subtitle">Every adjustment is recorded with your account and this reason.</span>
        </Field>
        </>}
      </form>
      {row && (
        <section className="adjust-extra" aria-label="Low-stock level">
          <h3>Low-stock level</h3>
          <p className="page-subtitle">Now: {Number(row.thresholdBaseUnit) > 0 ? `${row.thresholdBaseUnit} ${unit}` : "Never flags"}. Kitchens are warned at or below this amount. 0 means never.</p>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="number" min="0" step="any" inputMode="decimal" aria-label="New low-stock level" placeholder="New level" value={level} disabled={busy} onChange={(e) => setLevel(e.target.value)} style={{ width: 120 }} />
            <Button size="sm" variant="dark" type="button" disabled={busy || String(level).trim() === ""} onClick={saveLevel}>Save level</Button>
          </div>
          {errors.level && <span className="field__error" role="alert">{errors.level}</span>}
        </section>
      )}
      {row && onRemove && (
        <section className="adjust-extra adjust-extra--danger" aria-label="Remove the stock record">
          <h3>Remove this stock record</h3>
          <p className="page-subtitle">Deletes the balance and empties its batches. To fix a count, use an adjustment above instead.</p>
          <Button size="sm" variant="danger" type="button" disabled={busy} onClick={() => onRemove(row)}>Remove stock record</Button>
        </section>
      )}
    </Modal>
  );
}
