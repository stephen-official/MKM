import { useRef, useState } from "react";
import { Camera, Check, Loader2, RotateCcw } from "lucide-react";
import { api } from "../../api.js";
import { actAs } from "../../kitchenScope.js";
import { useToast } from "../../useToast.js";
import { todayInBusinessTz } from "../../businessTime.js";
import { Banner, Button, DateField, Modal } from "../../components/ui/index.jsx";
import { EXPIRY_CHIPS, STORAGE_OPTIONS, adminExpiryFor, emptyReceipt, expiryFromChip, receiptKeyOf, receiptPayload, receiptProblems, receiptReady } from "./receiving.js";
import "./receive.css";

const BASE = "/procurement/collaborative-purchase-orders";
const qty = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const amountText = (line) => (line.packId ? `${qty(line.packQuantity)} × ${line.packName}` : `${qty(line.qtyBaseUnit)} ${line.stockItemId?.unitId?.symbol || ""}`.trim());
const errorText = (error, fallback) => error?.response?.data?.message || fallback;

/** Shrinks a photo to at most 1600 px as JPEG so uploads stay small (the kitchen app does the same); the original if that fails. */
const shrinkPhoto = (file) => new Promise((resolve) => {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => resolve(blob || file), "image/jpeg", 0.85);
  };
  image.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
  image.src = url;
});

function PhotoButton({ label, url, busy, onPick }) {
  const input = useRef(null);
  return (
    <div className={`rv-photo${url ? " is-done" : ""}`}>
      <button type="button" disabled={busy} onClick={() => input.current?.click()} aria-label={url ? `Replace ${label.toLowerCase()}` : label}>
        {url ? <img src={url} alt="" /> : <span className="rv-photo__icon">{busy ? <Loader2 size={24} className="rv-spin" /> : <Camera size={24} />}</span>}
        <strong>{busy ? "Uploading…" : url ? <><Check size={13} aria-hidden="true" /> {label}</> : label}</strong>
        {url && !busy && <small><RotateCcw size={11} aria-hidden="true" /> Replace</small>}
      </button>
      <input ref={input} type="file" accept="image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onPick(file); }} />
    </div>
  );
}

function Chips({ options, value, onPick, label }) {
  return (
    <div className="rv-chips" role="group" aria-label={label}>
      {options.map((option) => <button key={option.key} type="button" className={value === option.key ? "is-on" : ""} aria-pressed={value === option.key} onClick={() => onPick(option.key)}>{option.label}</button>)}
    </div>
  );
}

function ItemCard({ order, kitchenId, line, form, today, onChange }) {
  const { showToast } = useToast();
  const [uploading, setUploading] = useState({});
  const product = line.stockItemId || {};
  const problems = receiptProblems(line, form, today);
  const adminExpiry = adminExpiryFor(order, line);
  const chip = EXPIRY_CHIPS.find((candidate) => expiryFromChip(candidate.key, today) === form.expiryDate)?.key || "";

  const upload = async (kind, file) => {
    setUploading((previous) => ({ ...previous, [kind]: true }));
    try {
      const body = new FormData();
      body.append("photo", await shrinkPhoto(file), `${kind}.jpg`);
      const { data } = await api.post(`${BASE}/${order._id}/photos`, body, { headers: { ...actAs(kitchenId).headers, "Content-Type": "multipart/form-data" } });
      onChange((latest) => ({ photos: { ...latest.photos, [kind]: data.url } })); // from the latest form: the other photo may have finished meanwhile
    } catch (error) {
      showToast(errorText(error, "Photo did not upload. Check the connection and try again."), "error");
    } finally {
      setUploading((previous) => ({ ...previous, [kind]: false }));
    }
  };

  return (
    <article className={`kg-row rv-item${problems.length === 0 ? " is-ready" : ""}`}>
      <header className="rv-item__head">
        <div><strong>{product.name || "Item"}</strong><span>{amountText(line)}</span></div>
        <span className={`rv-state${problems.length === 0 ? " is-ready" : ""}`}>{problems.length === 0 ? <><Check size={13} aria-hidden="true" /> Ready</> : `${problems.length} to do`}</span>
      </header>
      <div className="rv-photos">
        <PhotoButton label="Photo of goods" url={form.photos.goods} busy={uploading.goods} onPick={(file) => upload("goods", file)} />
        <PhotoButton label="Photo of label" url={form.photos.label} busy={uploading.label} onPick={(file) => upload("label", file)} />
      </div>
      <div className="rv-field">
        <span className="rv-label">Expiry date{expiryNeededText(line)}</span>
        <Chips label={`Expiry for ${product.name}`} options={EXPIRY_CHIPS} value={chip} onPick={(key) => onChange({ expiryDate: expiryFromChip(key, today) })} />
        <DateField value={form.expiryDate} min={today} aria-label={`Expiry date for ${product.name}`} placeholder="Or pick the date from the label" onChange={(event) => onChange({ expiryDate: event.target.value })} />
        {adminExpiry && (form.expiryDate === adminExpiry
          ? <small className="rv-note">Set by the central store. Change it if the label says otherwise.</small>
          : <button type="button" className="rv-revert" onClick={() => onChange({ expiryDate: adminExpiry })}><RotateCcw size={13} aria-hidden="true" /> Central store said {adminExpiry} — use that</button>)}
      </div>
      <div className="rv-field">
        <span className="rv-label">Storage</span>
        <Chips label={`Storage for ${product.name}`} options={STORAGE_OPTIONS} value={form.storage} onPick={(key) => onChange({ storage: key })} />
      </div>
      <div className="rv-row">
        <div className="rv-field">
          <span className="rv-label">Made on (optional)</span>
          <DateField value={form.mfgDate} max={today} aria-label={`Manufacture date for ${product.name}`} placeholder="Date on the label" onChange={(event) => onChange({ mfgDate: event.target.value })} />
        </div>
        <div className="rv-field">
          <span className="rv-label">Batch no. on label (optional)</span>
          <input type="text" value={form.lotNumber} maxLength={60} placeholder="e.g. B-4471" aria-label={`Batch number for ${product.name}`} onChange={(event) => onChange({ lotNumber: event.target.value })} />
        </div>
      </div>
      {problems.length > 0 && <p className="rv-todo">Still needed: {problems.join(", ")}</p>}
    </article>
  );
}
const expiryNeededText = (line) => (line?.stockItemId?.expiryRequired === false ? " (optional)" : "");

/* Receive a delivery for a kitchen: the admin does the kitchen's own job (POST /:id/receive), named with X-Act-As-Kitchen,
   so the server runs the kitchen's receiving code and records the admin as the doer. Retry-safe like HungerHunt's
   Receive: one token per attempt (the server answers a repeat with the receipt already booked, never a second one),
   a guard against a double tap, and a fresh token only after a refusal (4xx), since anything else may have landed. */
export function ReceiveDialog({ order, kitchen, lines, onClose, onDone }) {
  const { showToast } = useToast();
  const today = todayInBusinessTz();
  const [forms, setForms] = useState(() => Object.fromEntries(lines.map((line) => [receiptKeyOf(line), emptyReceipt(adminExpiryFor(order, line))])));
  const [busy, setBusy] = useState(false);
  const tokenRef = useRef(crypto.randomUUID());
  const savingRef = useRef(false);
  const ready = receiptReady(lines, forms, today);
  const readyCount = lines.filter((line) => receiptProblems(line, forms[receiptKeyOf(line)], today).length === 0).length;
  /** `change` is a partial form, or a function of the latest form returning one. */
  const update = (line, change) => setForms((previous) => {
    const current = previous[receiptKeyOf(line)];
    return { ...previous, [receiptKeyOf(line)]: { ...current, ...(typeof change === "function" ? change(current) : change) } };
  });

  const submit = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setBusy(true);
    try {
      await api.post(`${BASE}/${order._id}/receive`, receiptPayload(lines, forms), { headers: { ...actAs(kitchen._id).headers, "Idempotency-Key": tokenRef.current } });
      showToast(`Received into ${kitchen.name}'s stock`, "success");
      onDone();
    } catch (error) {
      showToast(errorText(error, "Could not save. Check the connection and try again."), "error");
      if (error?.response?.status >= 400 && error.response.status < 500) tokenRef.current = crypto.randomUUID();
      if (["ALREADY_DELIVERED", "NOT_DISPATCHED"].includes(error?.response?.data?.code)) onDone();
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal wide title={`Receive delivery · ${kitchen.name}`} onClose={() => !busy && onClose()} actions={(
      <>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} disabled={busy || !ready}>{busy ? "Saving…" : "Add to stock"}</Button>
      </>
    )}>
      <Banner variant="info">You are doing this for {kitchen.name}. It is recorded as done by you, and the kitchen will see it.</Banner>
      <p className="rv-intro">Take two photos of each item and enter the dates from the label. Only the items on the way are listed{order.supplier?.name ? `, from ${order.supplier.name}` : ""}.</p>
      <div className="rv-items">
        {lines.map((line) => <ItemCard key={receiptKeyOf(line)} order={order} kitchenId={kitchen._id} line={line} form={forms[receiptKeyOf(line)]} today={today} onChange={(change) => update(line, change)} />)}
      </div>
      <p className="rv-count"><strong>{readyCount} of {lines.length}</strong> {lines.length === 1 ? "item" : "items"} ready</p>
    </Modal>
  );
}
