import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, Loader2, MessageSquare, PackageX, Send, Wrench, X } from "lucide-react";
import { toast } from "react-hot-toast";
import { api } from "../../api";
import { useKitchenChanges } from "../../liveUpdates";
import Select from "../ui/Select";
import { CATEGORIES, ISSUE_KINDS, NOTE_MAX, addLine, emptyIssue, issueErrors, issuePayload, issueStatus, removeLine, stockChoices } from "../../features/kitchen/issues";
import "./ProductRequestSheet.css";
import "./KitchenIssueSheet.css";

const KIND_ICON = { damaged_stock: PackageX, message: MessageSquare, equipment: Wrench };
const errorText = (error, fallback) => error?.response?.data?.message || fallback;
const when = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "");

/** One photo for the issue: tap to take or choose it; it uploads at once and shows as a thumbnail. */
function PhotoPicker({ url, onChange }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file) => {
    setBusy(true);
    try {
      const body = new FormData();
      body.append("photo", file);
      const { data } = await api.post("/issues/photos", body, { headers: { "Content-Type": "multipart/form-data" } });
      onChange(data.url);
    } catch (error) {
      toast.error(errorText(error, "The photo did not upload. Try again."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="kis-photo">
      <button type="button" className="kg-chip" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 size={16} className="kis-spin" aria-hidden="true" /> : <Camera size={16} aria-hidden="true" />}
        {busy ? "Uploading…" : url ? "Change photo" : "Add a photo (optional)"}
      </button>
      {url && !busy && <><img src={url} alt="Your photo" /><button type="button" className="kis-link" onClick={() => onChange("")}>Remove</button></>}
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) pick(file); }} />
    </div>
  );
}

/** "Tell the office": damaged stock, a message or an equipment repair, and what the office answered. Opened from Home. */
export default function KitchenIssueSheet({ items = [], onClose }) {
  const [form, setForm] = useState(emptyIssue());
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState(null);
  const choices = useMemo(() => stockChoices(items), [items]);

  const loadHistory = useCallback(() => api.get("/issues/me").then(({ data }) => setHistory(data)).catch(() => setHistory((previous) => previous || [])), []);
  useEffect(() => { loadHistory(); }, [loadHistory]);
  // The office marking one as looked at or answering it arrives live.
  useKitchenChanges(["issues"], () => loadHistory());
  useEffect(() => {
    const onKey = (event) => { if (event.key === "Escape" && !event.defaultPrevented) onClose(); };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = previous; document.removeEventListener("keydown", onKey); };
  }, [onClose]);

  const set = (patch) => { setForm((previous) => ({ ...previous, ...patch })); setErrors({}); };
  const submit = async () => {
    if (saving) return;
    const found = issueErrors(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      await api.post("/issues", issuePayload(form));
      toast.success("Sent to the office. You will see their answer below.");
      setForm(emptyIssue());
      loadHistory();
    } catch (error) {
      toast.error(errorText(error, "Could not send. Check the connection and try again."));
    } finally {
      setSaving(false);
    }
  };
  const fieldError = (key) => errors[key] && <small className="kis-error" role="alert">{errors[key]}</small>;

  return (
    <div className="kpr-layer" role="presentation">
      <button type="button" className="kpr-backdrop" onClick={onClose} aria-label="Close" />
      <section className="kpr-panel" role="dialog" aria-modal="true" aria-labelledby="issue-title">
        <header className="kpr-head">
          <div><p className="kg-label">Something wrong?</p><h2 id="issue-title">Tell the office</h2></div>
          <button type="button" className="kg-chip kpr-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="kpr-body">
          <section className="kg-glass kpr-form" aria-label="New issue">
            <div className="kpr-field kpr-field--wide">
              <span>What is it about?</span>
              <div className="kis-kinds" role="group" aria-label="What is it about?">
                {ISSUE_KINDS.map((kind) => {
                  const Icon = KIND_ICON[kind.id];
                  return (
                    <button key={kind.id} type="button" className={`kis-kind${form.kind === kind.id ? " is-on" : ""}`} aria-pressed={form.kind === kind.id} onClick={() => set({ ...emptyIssue(kind.id) })}>
                      <Icon size={20} aria-hidden="true" /><strong>{kind.label}</strong><small>{kind.hint}</small>
                    </button>
                  );
                })}
              </div>
              {fieldError("kind")}
            </div>

            {form.kind && (
              <>
                <label className="kpr-field kpr-field--wide">
                  <span>Reason</span>
                  <Select value={form.category} onChange={(e) => set({ category: e.target.value })} aria-label="Reason">
                    <option value="">Choose a reason</option>
                    {CATEGORIES[form.kind].map((name) => <option key={name} value={name}>{name}</option>)}
                  </Select>
                  {fieldError("category")}
                </label>
                {form.kind === "equipment" && (
                  <label className="kpr-field kpr-field--wide">
                    <span>Which equipment?</span>
                    <input value={form.equipmentName} maxLength={100} placeholder="e.g. Walk-in fridge" onChange={(e) => set({ equipmentName: e.target.value })} />
                    {fieldError("equipmentName")}
                  </label>
                )}
                {form.kind === "damaged_stock" && (
                  <div className="kpr-field kpr-field--wide">
                    <span>Which items? (optional)</span>
                    {choices.length > 0 && (
                      <Select value="" onChange={(e) => { const choice = choices.find((c) => c.id === e.target.value); if (choice) set({ lines: addLine(form.lines, choice) }); }} aria-label="Add an item">
                        <option value="">Add an item</option>
                        {choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
                      </Select>
                    )}
                    {form.lines.length > 0 && (
                      <ul className="kis-lines">
                        {form.lines.map((line) => (
                          <li key={line.stockItemId}>
                            <strong>{line.name}</strong>
                            <input type="number" min="0" step="any" inputMode="decimal" aria-label={`Amount of ${line.name}`} value={line.qty}
                              onChange={(e) => set({ lines: form.lines.map((l) => (l.stockItemId === line.stockItemId ? { ...l, qty: e.target.value } : l)) })} />
                            <em>{line.unit}</em>
                            <button type="button" className="kg-chip kis-x" aria-label={`Remove ${line.name}`} onClick={() => set({ lines: removeLine(form.lines, line.stockItemId) })}><X size={14} aria-hidden="true" /></button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {fieldError("lines")}
                  </div>
                )}
                <label className="kpr-field kpr-field--wide">
                  <span>What happened?</span>
                  <textarea rows="3" value={form.note} maxLength={NOTE_MAX} placeholder="Tell the office in your own words" onChange={(e) => set({ note: e.target.value })} />
                  {fieldError("note")}
                </label>
                <div className="kpr-field kpr-field--wide"><PhotoPicker url={form.photoUrl} onChange={(photoUrl) => set({ photoUrl })} /></div>
                <button type="button" className="kg-btn kpr-submit" onClick={submit} disabled={saving}>
                  <Send size={16} aria-hidden="true" />{saving ? "Sending…" : "Send to the office"}
                </button>
                <p className="kpr-hint">The office reads every message and writes back here.</p>
              </>
            )}
          </section>

          <section className="kpr-history" aria-labelledby="issue-history">
            <div className="kpr-history__head"><h3 id="issue-history">Your messages</h3>{Array.isArray(history) && history.length > 0 && <span>{history.length}</span>}</div>
            {history === null ? <p className="kg-glass kpr-empty">Loading…</p> : history.length === 0 ? (
              <p className="kg-glass kpr-empty">Nothing sent yet.</p>
            ) : (
              <ul className="kpr-rows kis-history">
                {history.map((issue) => {
                  const status = issueStatus(issue.kind, issue.status);
                  return (
                    <li key={issue._id} className="kg-row">
                      <div>
                        <strong>{issue.kind === "equipment" && issue.equipmentName ? `${issue.category} · ${issue.equipmentName}` : issue.category}</strong>
                        <small>Sent {when(issue.createdAt)} · {ISSUE_KINDS.find((k) => k.id === issue.kind)?.label}</small>
                        {issue.answer && <p className="kis-answer"><Check size={13} aria-hidden="true" /> <span>{issue.answer.text}</span><small>{issue.answer.by ? `${issue.answer.by} · ` : ""}{when(issue.answer.at)}</small></p>}
                      </div>
                      <span className={`kg-pill kg-pill--${status.tone}`}>{status.label}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </section>
    </div>
  );
}
