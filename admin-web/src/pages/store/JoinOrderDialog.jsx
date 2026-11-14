import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "../../api.js";
import { actAs } from "../../kitchenScope.js";
import { useToast } from "../../useToast.js";
import { Button, Modal } from "../../components/ui/index.jsx";
import { ItemRows } from "../planning/ItemRows.jsx";
import { linesPayload, linesReady, orderTitle } from "../planning/planning.js";
import { kitchensToJoin } from "./storeOrders.js";

const BASE = "/procurement/collaborative-purchase-orders";
const errorText = (error, fallback) => error?.response?.data?.message || fallback;

/* Add a kitchen to an open order, the way the kitchen would join it from its own app (POST /:id/contributions), named
   with X-Act-As-Kitchen so the server runs the kitchen's own join rules and records the admin as the one who added it.
   The kitchen chosen in the side menu is picked for you if it is not on the order yet; otherwise you pick one. */
export function JoinOrderDialog({ order, defaultKitchenId, onClose, onDone }) {
  const { showToast } = useToast();
  const [kitchens, setKitchens] = useState(null);
  const [products, setProducts] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [kitchenId, setKitchenId] = useState("");
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api.get("/inventory/godowns"), api.get("/inventory/stock-items")])
      .then(([kitchenRes, productRes]) => {
        const free = kitchensToJoin(order, Array.isArray(kitchenRes.data) ? kitchenRes.data : []);
        setKitchens(free);
        setProducts((productRes.data || []).filter((product) => !product.archived).map((product) => ({ ...product, stockGroup: product.stockGroupId?.name || "" })));
        if (free.some((kitchen) => String(kitchen._id) === defaultKitchenId)) setKitchenId(defaultKitchenId);
      })
      .catch(() => setLoadError("Could not load the kitchens. Close this and try again."));
  }, [order, defaultKitchenId]);

  const kitchen = kitchens?.find((candidate) => String(candidate._id) === kitchenId);
  const ready = Boolean(kitchen) && linesReady(rows);
  let hint = "";
  if (!kitchen) hint = "Choose the kitchen to add.";
  else if (rows.length === 0) hint = "Add at least one product.";
  else if (!linesReady(rows)) hint = "Every item needs an amount above 0.";
  else hint = `${kitchen.name} will see it on the order, recorded as added by you.`;

  const submit = async (event) => {
    event.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    try {
      await api.post(`${BASE}/${order._id}/contributions`, { items: linesPayload(rows) }, actAs(kitchenId));
      showToast(`${kitchen.name} added to the order`, "success");
      onDone();
    } catch (error) {
      showToast(errorText(error, "Could not add the kitchen. Check the connection and try again."), "error");
      if (["ORDER_CLOSED", "ALREADY_JOINED"].includes(error?.response?.data?.code)) onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Add a kitchen · ${orderTitle(order)}`} onClose={() => !busy && onClose()} closeButton="right" wide dismissible={!busy}>
      <form className="pl-editor" onSubmit={submit} noValidate>
        {loadError ? <p className="pl-error" role="alert">{loadError}</p> : !kitchens || !products ? (
          <p className="kp-hint" role="status"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading…</p>
        ) : kitchens.length === 0 ? (
          <p className="kp-hint">Every kitchen is already on this order.</p>
        ) : (
          <>
            <fieldset className="pl-step">
              <legend>1 · Which kitchen?</legend>
              <div className="pl-choices">
                {kitchens.map((candidate) => (
                  <button key={candidate._id} type="button" className={`kg-chip pl-choice${kitchenId === String(candidate._id) ? " is-picked" : ""}`} aria-pressed={kitchenId === String(candidate._id)} onClick={() => setKitchenId(String(candidate._id))}>
                    {candidate.name}
                  </button>
                ))}
              </div>
            </fieldset>
            <div className="pl-step pl-step--items">
              <p className="pl-step__legend">2 · Items</p>
              <ItemRows rows={rows} setRows={setRows} products={products} busy={busy} showChanges={false} />
            </div>
          </>
        )}
        <p className={kitchen && rows.length > 0 && !ready ? "pl-error" : "kp-hint"}>{hint}</p>
        <div className="pl-editor__actions">
          <Button type="button" variant="danger" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || !ready}>{busy ? "Adding…" : "Add to order"}</Button>
        </div>
      </form>
    </Modal>
  );
}
