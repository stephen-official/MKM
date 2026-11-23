import { useEffect, useState } from "react";
import { AlertTriangle, Check, Loader2, X } from "lucide-react";
import { api } from "../../api.js";
import { Button, Modal } from "../../components/ui/index.jsx";
import { ItemRows } from "./ItemRows.jsx";
import { dayText, linesPayload, linesReady, neededByPreview } from "./planning.js";

/**
 * Admin popup: start an order for one or more kitchens (Anand, 2026-11-21: several kitchens, each with its own items), as if they
 * had started it. Three steps, all taps: the kitchens, when it is needed (Settings › Ordering rules, or Urgent), and the items for
 * each kitchen. The popup grows and scrolls as items are added (no inner scroll box).
 * onStart({ godownId, neededIn | emergency, items, alsoFor? }, kitchenNames) resolves true when the order was made.
 */
export function NewOrderDialog({ products, busy, onStart, onClose }) {
  const [kitchens, setKitchens] = useState(null);
  const [settings, setSettings] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [picked, setPicked] = useState([]); // kitchen ids, in the order they were picked; the first one starts the order
  const [when, setWhen] = useState(""); // a neededIn key, or "urgent"
  const [rowsBy, setRowsBy] = useState({}); // kitchen id → its item rows

  useEffect(() => {
    Promise.all([api.get("/inventory/godowns"), api.get("/ordering-settings")])
      .then(([kitchenRes, settingsRes]) => {
        setKitchens((kitchenRes.data || []).filter((k) => k.active !== false));
        setSettings(settingsRes.data?.settings || null);
      })
      .catch(() => setLoadError("Could not load the kitchens. Close this and try again."));
  }, []);

  const chosen = picked.map((id) => kitchens?.find((k) => k._id === id)).filter(Boolean);
  const rowsOf = (id) => rowsBy[id] || [];
  const toggle = (id) => setPicked((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));
  const neededBy = neededByPreview(when, settings);
  const empty = chosen.find((k) => rowsOf(k._id).length === 0);
  const ready = chosen.length > 0 && Boolean(neededBy) && !empty && chosen.every((k) => linesReady(rowsOf(k._id)));
  const names = chosen.map((k) => k.name).join(", ");

  const start = async (event) => {
    event.preventDefault();
    if (busy || !ready) return;
    const timing = when === "urgent" ? { emergency: true } : { neededIn: when };
    const [first, ...rest] = chosen;
    await onStart({
      godownId: first._id, ...timing, items: linesPayload(rowsOf(first._id)),
      ...(rest.length ? { alsoFor: rest.map((k) => ({ godownId: k._id, items: linesPayload(rowsOf(k._id)) })) } : {}),
    }, names);
  };

  let hint = "";
  if (!chosen.length) hint = "Choose the kitchens this order is for.";
  else if (!neededBy) hint = "Choose when it is needed.";
  else if (empty) hint = `Add at least one product for ${empty.name}.`;
  else if (!ready) hint = "Every item needs an amount above 0.";
  else hint = `${names} will see this order, and other kitchens can add to it until it closes.`;

  return (
    <Modal title="New order" onClose={() => !busy && onClose()} closeButton="right" wide dismissible={!busy}>
      <form className="pl-editor pl-editor--new" onSubmit={start} noValidate>
        {loadError ? <p className="pl-error" role="alert">{loadError}</p> : !kitchens || !settings ? (
          <p className="kp-hint" role="status"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading…</p>
        ) : (
          <>
            <fieldset className="pl-step">
              <legend>1 · For which kitchens?</legend>
              <div className="pl-choices">
                {kitchens.map((k) => (
                  <button key={k._id} type="button" className={`kg-chip pl-choice${picked.includes(k._id) ? " is-picked" : ""}`} aria-pressed={picked.includes(k._id)} onClick={() => toggle(k._id)}>
                    {k.name}
                  </button>
                ))}
              </div>
              <p className="pl-step__note">Pick one or more; each gets its own items below.</p>
            </fieldset>

            <fieldset className="pl-step">
              <legend>2 · Needed in</legend>
              <div className="pl-choices">
                {settings.neededInOptions.map((option) => (
                  <button key={option.key} type="button" className={`kg-chip pl-choice${when === option.key ? " is-picked" : ""}`} aria-pressed={when === option.key} onClick={() => setWhen(option.key)}>
                    {option.label}
                  </button>
                ))}
                <button type="button" className={`kg-chip pl-choice pl-choice--urgent${when === "urgent" ? " is-picked" : ""}`} aria-pressed={when === "urgent"} onClick={() => setWhen("urgent")}>
                  <AlertTriangle size={14} aria-hidden="true" /> Urgent
                </button>
              </div>
              {neededBy && <p className="pl-step__note">Needed by <strong>{dayText(neededBy, when === "urgent")}</strong></p>}
            </fieldset>

            <div className="pl-step pl-step--items">
              <p className="pl-step__legend">3 · Items</p>
              {chosen.length === 0 ? <p className="kp-hint">Pick a kitchen first.</p> : chosen.map((k) => (
                <section key={k._id} className="pl-kitchen-items" aria-label={`Items for ${k.name}`}>
                  {chosen.length > 1 && <h4>Items for {k.name}</h4>}
                  <ItemRows rows={rowsOf(k._id)} setRows={(next) => setRowsBy((current) => ({ ...current, [k._id]: typeof next === "function" ? next(current[k._id] || []) : next }))}
                    products={products} busy={busy} showChanges={false} searchFirst />
                </section>
              ))}
            </div>
          </>
        )}

        <p className={chosen.length && neededBy && !empty && !ready ? "pl-error" : "kp-hint"}>{hint}</p>
        {/* Round icons with hover words, centred (Anand, 2026-11-21): red ✕ Cancel, green ✓ Start order. */}
        <div className="modal-actions pl-editor__icons pl-new__icons">
          <Button type="button" variant="ghost" className="icon-tip icon-tip--up icon-accent icon-accent--no" aria-label="Cancel" data-tip="Cancel" disabled={busy} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </Button>
          <Button type="submit" variant="ghost" className="icon-tip icon-tip--up icon-accent icon-accent--ok" aria-label="Start order" data-tip={busy ? "Starting…" : ready ? "Start order" : "Start order (fill in the steps first)"} disabled={busy || !ready}>
            <Check size={18} aria-hidden="true" />
          </Button>
        </div>
      </form>
    </Modal>
  );
}
