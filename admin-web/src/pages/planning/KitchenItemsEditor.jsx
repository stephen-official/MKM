import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button, Modal } from "../../components/ui/index.jsx";
import { ItemRows } from "./ItemRows.jsx";
import { changeCount, editableLines, linesPayload, linesReady } from "./planning.js";

/**
 * Super-admin popup: change one kitchen's items on an order still being planned. Each item has − / + around its
 * amount and a bin; a removed item stays struck through with Undo; products are added from a search box. Every changed
 * row shows what the kitchen will see (was 10 kg ↑ More). onSave(items) resolves true when saved.
 * `embedded` (Anand, 2026-11-20): drawn inside the order popup instead of a popup of its own (the order popup puts the title
 * "Change items · <kitchen>" above it), with ✕ Cancel and ✓ Save as round icons centred at the bottom.
 * `adding` (Anand, 2026-11-20, embedded only): starts empty and adds items for a kitchen, approved straight away; `children`
 * (the kitchen picker) sit above the rows, and `canSave` holds Save back until a kitchen is chosen.
 * `toBuy` (Anand, 2026-11-24, Purchasing › To buy): every item can change though all are approved (they stay approved); items
 * turned down earlier are left out, as they cannot come back.
 */
export function KitchenItemsEditor({ kitchenName, orderName, share, products, busy, onSave, onClose, embedded = false, adding = false, toBuy = false, canSave = true, children }) {
  const [rows, setRows] = useState(() => (toBuy
    ? editableLines({ ...share, items: (share?.items || []).filter((line) => !line.rejectedAt) }).map((row) => ({ ...row, approved: false }))
    : editableLines(share)));
  const changes = changeCount(rows);
  const ready = linesReady(rows);
  const keptCount = rows.filter((row) => !row.removed).length;

  const save = async (event) => {
    event.preventDefault();
    if (busy || !ready || changes === 0 || !canSave) return;
    await onSave(linesPayload(rows));
  };

  let hint = adding ? "Approved straight away. The kitchen sees what you added." : toBuy ? "Everything stays approved. The kitchen will see these changes." : "The kitchen will see these changes.";
  if (adding && keptCount === 0) hint = "Search for a product to add it.";
  else if (keptCount === 0) hint = toBuy ? "A kitchen keeps at least one item. To take it off the order, use Remove kitchen." : "A kitchen keeps at least one item. Undo a removal to save.";
  else if (!ready) hint = "Every item needs an amount above 0.";
  else if (changes === 0) hint = "Nothing changed yet.";

  const saveLabel = adding ? (keptCount ? `Add ${keptCount} ${keptCount === 1 ? "item" : "items"}` : "Add items")
    : changes === 0 ? "Save changes" : `Save ${changes} ${changes === 1 ? "change" : "changes"}`;
  const problem = keptCount === 0 ? !adding : !ready;
  if (embedded) {
    return (
      <form className="pl-editor pl-editor--embedded" onSubmit={save} noValidate>
        {children}
        <ItemRows rows={rows} setRows={setRows} products={products} busy={busy} />
        <p className={problem ? "pl-error" : "kp-hint"} role={problem ? "alert" : undefined}>{hint}</p>
        <div className="modal-actions pl-editor__icons">
          <Button type="button" variant="ghost" className="icon-tip icon-tip--up" aria-label="Cancel" data-tip="Cancel" disabled={busy} onClick={onClose}><X size={18} aria-hidden="true" /></Button>
          <Button type="submit" variant="ghost" className="icon-tip icon-tip--up plan-icon plan-icon--approve" aria-label={saveLabel} data-tip={busy ? "Saving…" : saveLabel} disabled={busy || !ready || changes === 0 || !canSave}><Check size={18} aria-hidden="true" /></Button>
        </div>
      </form>
    );
  }

  return (
    <Modal title={`Change items · ${kitchenName}`} onClose={() => !busy && onClose()} closeButton="right" wide dismissible={!busy}>
      <form className="pl-editor" onSubmit={save} noValidate>
        <p className="pl-editor__order">{orderName}</p>
        <ItemRows rows={rows} setRows={setRows} products={products} busy={busy} />

        <p className={keptCount === 0 || !ready ? "pl-error" : "kp-hint"} role={keptCount === 0 || !ready ? "alert" : undefined}>{hint}</p>
        <div className="pl-editor__actions">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || !ready || changes === 0}>
            {busy ? "Saving…" : changes === 0 ? "Save changes" : `Save ${changes} ${changes === 1 ? "change" : "changes"}`}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
