import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, Check, Loader2, Mic, RotateCcw, Square, Trash2 } from "lucide-react";
import { api } from "../../api.js";
import { actAs } from "../../kitchenScope.js";
import { useToast } from "../../useToast.js";
import { todayInBusinessTz } from "../../businessTime.js";
import { Banner, Button, DateField, Modal } from "../../components/ui/index.jsx";
import { EXPIRY_CHIPS, PROBLEM_REASONS, STORAGE_OPTIONS, adminExpiryFor, emptyProblem, emptyReceipt, expiryFromChip, expiryNeeded, receiptKeyOf, receiptPayload, receiptProblems, receiptReady, usableQty } from "./receiving.js";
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

const canRecord = () => typeof window !== "undefined" && Boolean(window.MediaRecorder && navigator.mediaDevices?.getUserMedia);
const recordingType = () => ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => window.MediaRecorder?.isTypeSupported?.(type)) || "";

/** Tap to record, tap to stop; the note uploads straight away (for the named kitchen). Hidden where the browser cannot record. */
function VoiceNote({ orderId, kitchenId, url, onChange }) {
  const { showToast } = useToast();
  const [state, setState] = useState("idle"); // idle | recording | uploading
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef(null);
  useEffect(() => {
    if (state !== "recording") return undefined;
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [state]);
  useEffect(() => () => { try { recorder.current?.stream?.getTracks().forEach((track) => track.stop()); } catch { /* nothing to stop */ } }, []);
  if (!canRecord()) return null;

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = recordingType();
      const media = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks = [];
      media.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
      media.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        setState("uploading");
        try {
          const blob = new Blob(chunks, { type: media.mimeType || type || "audio/webm" });
          const body = new FormData();
          body.append("audio", blob, `note.${blob.type.includes("mp4") ? "m4a" : "webm"}`);
          const { data } = await api.post(`${BASE}/${orderId}/voice-notes`, body, { headers: { ...actAs(kitchenId).headers, "Content-Type": "multipart/form-data" } });
          onChange(data.url);
        } catch (error) {
          showToast(errorText(error, "Voice note did not upload. Try again."), "error");
        } finally {
          setState("idle");
        }
      };
      recorder.current = media;
      media.start();
      setSeconds(0);
      setState("recording");
      // Stops by itself after two minutes so a forgotten recording does not grow.
      setTimeout(() => { if (media.state === "recording") media.stop(); }, 120_000);
    } catch {
      showToast("Could not use the microphone. Allow it in the browser and try again.", "error");
    }
  };

  if (url) return (
    <div className="rv-voice">
      <audio controls src={url} preload="none" />
      <button type="button" className="rv-revert" onClick={() => onChange("")} aria-label="Remove voice note"><Trash2 size={14} aria-hidden="true" /> Remove</button>
    </div>
  );
  return (
    <button type="button" className={`rv-record${state === "recording" ? " is-recording" : ""}`} disabled={state === "uploading"} onClick={state === "recording" ? () => recorder.current?.stop() : start}>
      {state === "uploading" ? <><Loader2 size={16} className="rv-spin" /> Uploading…</>
        : state === "recording" ? <><Square size={16} /> Stop ({seconds}s)</>
          : <><Mic size={16} /> Record a voice note (optional)</>}
    </button>
  );
}

function ItemCard({ order, kitchenId, line, form, today, onChange }) {
  const { showToast } = useToast();
  const [uploading, setUploading] = useState({});
  const product = line.stockItemId || {};
  const problems = receiptProblems(line, form, today);
  const problem = form.problem;
  const needsExpiry = problem ? usableQty(problem) > 0 && expiryNeeded(line) : expiryNeeded(line);
  const unit = product.unitId?.symbol || "units";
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
        <span className={`rv-state${problems.length === 0 ? " is-ready" : ""}`}>{problems.length === 0 ? <><Check size={13} aria-hidden="true" /> {problem ? "Problem ready to save" : "Ready"}</> : `${problems.length} to do`}</span>
      </header>
      <div className="rv-photos">
        <PhotoButton label="Photo of goods" url={form.photos.goods} busy={uploading.goods} onPick={(file) => upload("goods", file)} />
        <PhotoButton label={problem ? "Photo of label (optional)" : "Photo of label"} url={form.photos.label} busy={uploading.label} onPick={(file) => upload("label", file)} />
      </div>
      <button type="button" className={`rv-problem-toggle${problem ? " is-on" : ""}`} aria-pressed={Boolean(problem)} onClick={() => onChange({ problem: problem ? null : emptyProblem() })}>
        <AlertTriangle size={16} aria-hidden="true" /> {problem ? "Problem with this item: tap to cancel" : "Problem with this item?"}
      </button>
      {problem && (
        <div className="rv-problem">
          <div className="rv-field">
            <span className="rv-label">What went wrong</span>
            <Chips label={`Problem with ${product.name}`} options={PROBLEM_REASONS} value={problem.reason} onPick={(key) => onChange({ problem: { ...problem, reason: key } })} />
          </div>
          <div className="rv-field">
            <span className="rv-label">Usable amount that arrived ({unit})</span>
            <input type="text" inputMode="decimal" value={problem.receivedQty} placeholder="0" aria-label={`Usable amount of ${product.name} that arrived`}
              onChange={(event) => /^\d*(\.\d{0,3})?$/.test(event.target.value) && onChange({ problem: { ...problem, receivedQty: event.target.value } })} />
            <small className="rv-note">Ordered: {amountText(line)}. Enter 0 if none of it can be used.</small>
          </div>
          <div className="rv-field">
            <span className="rv-label">Note (optional)</span>
            <textarea rows={2} value={problem.note} maxLength={500} placeholder="e.g. two bags torn and wet" aria-label={`Note about ${product.name}`} onChange={(event) => onChange({ problem: { ...problem, note: event.target.value } })} />
          </div>
          <VoiceNote orderId={order._id} kitchenId={kitchenId} url={problem.voiceNoteUrl} onChange={(url) => onChange({ problem: { ...problem, voiceNoteUrl: url } })} />
          <p className="rv-note">This goes to Delivery problems (Purchasing › Orders), where you decide what enters stock. The usable part still needs its details below.</p>
        </div>
      )}
      <div className="rv-field">
        <span className="rv-label">Expiry date{needsExpiry ? "" : " (optional)"}</span>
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
  const hasProblems = Object.values(forms).some((form) => form.problem);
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
      const raised = Object.values(forms).filter((form) => form.problem).length;
      showToast(raised ? `Saved. ${raised === 1 ? "1 problem" : `${raised} problems`} raised for ${kitchen.name}` : `Received into ${kitchen.name}'s stock`, "success");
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
        <Button onClick={submit} disabled={busy || !ready}>{busy ? "Saving…" : hasProblems ? "Save and raise problems" : "Add to stock"}</Button>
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
