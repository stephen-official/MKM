import { useRef, useState } from "react";
import { api } from "../../api.js";
import { actAs } from "../../kitchenScope.js";
import { useToast } from "../../useToast.js";
import { Banner, Button, Field, Modal, Select } from "../../components/ui/index.jsx";

const errorText = (error, fallback) => error?.response?.data?.message || fallback;

/* Ask for a product that is not listed yet, on a kitchen's behalf: the kitchen's own "Request a new product" form
   (POST /product-requests), named with X-Act-As-Kitchen so the server files it as that kitchen's request and records
   the admin as the one who asked. It then waits in the list like any other request. The same fields and words as the
   kitchen's sheet. A guard stops a double tap from filing it twice. */
export function RequestForKitchenDialog({ kitchen, units, onClose, onDone }) {
  const { showToast } = useToast();
  const [form, setForm] = useState({ name: "", unitSymbol: "", brand: "", note: "" });
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const set = (patch) => setForm((previous) => ({ ...previous, ...patch }));
  const ready = form.name.trim().length > 0;

  const submit = async (event) => {
    event.preventDefault();
    if (!ready || sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      await api.post("/product-requests", form, actAs(kitchen._id));
      showToast(`Requested for ${kitchen.name}. It is in the list below.`, "success");
      onDone();
    } catch (error) {
      showToast(errorText(error, "Could not send the request. Check the connection and try again."), "error");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal title={`Request a new product · ${kitchen.name}`} onClose={() => !busy && onClose()} dismissible={!busy} actions={(
      <>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" form="request-for-kitchen" disabled={busy || !ready}>{busy ? "Sending…" : "Send request"}</Button>
      </>
    )}>
      <Banner variant="info">You are asking for this on behalf of {kitchen.name}. It is recorded as asked by you, and the kitchen will see it.</Banner>
      <form id="request-for-kitchen" onSubmit={submit} style={{ display: "grid", gap: 12, marginTop: 12 }} noValidate>
        <Field label="Product name">
          <input value={form.name} maxLength={120} placeholder="e.g. Basmati rice" autoFocus onChange={(event) => set({ name: event.target.value })} />
        </Field>
        <Field label="Unit (optional)">
          <Select value={form.unitSymbol} onChange={(event) => set({ unitSymbol: event.target.value })} aria-label="Unit">
            <option value="">Not sure</option>
            {(units || []).map((unit) => <option key={unit.symbol} value={unit.symbol}>{unit.name && unit.name.toLowerCase() !== unit.symbol.toLowerCase() ? `${unit.name} (${unit.symbol})` : unit.name || unit.symbol}</option>)}
          </Select>
        </Field>
        <Field label="Brand (optional)">
          <input value={form.brand} maxLength={80} placeholder="Any brand" onChange={(event) => set({ brand: event.target.value })} />
        </Field>
        <Field label="Why is it needed? (optional)">
          <textarea rows="3" value={form.note} maxLength={500} placeholder="What it is for, how much is used" onChange={(event) => set({ note: event.target.value })} />
        </Field>
      </form>
    </Modal>
  );
}
