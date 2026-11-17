import { useRef, useState } from "react";
import { Check, Edit3, ImagePlus, X } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { DangerZone } from "../../components/ui/index.jsx";
import { phoneInput } from "./kitchenUsers.js";

const errorOf = (error, fallback) => error?.response?.data?.message || fallback;
const initial = (name) => String(name || "").trim().charAt(0).toUpperCase() || "?";

/** The "Kitchen" section of an opened kitchen card on the Users page: its details, and the pencil to edit them, the logo, or
 *  delete the kitchen. `userCount` is everyone assigned here (switched off too); a kitchen with users cannot be deleted. */
export function KitchenDetails({ kitchen, userCount, onChanged, confirm }) {
  const { showToast } = useToast();
  const fileRef = useRef(null);
  const [editing, setEditing] = useState(false);
  // The central store is marked once and stays (Anand, 2026-11-02), so it is shown but not edited here.
  const detailsOf = (k) => ({ name: k.name, address: k.address || "", inChargeName: k.inChargeName || "", phone: k.phone || "" });
  const [details, setDetails] = useState(() => detailsOf(kitchen));
  const name = details.name;
  const set = (patch) => setDetails((prev) => ({ ...prev, ...patch }));
  const [logo, setLogo] = useState(null); // staged until Save: { file, preview } for a new one, { remove: true } to take it off
  const [saving, setSaving] = useState(false);
  const shownLogo = logo?.preview || (logo?.remove ? "" : kitchen.logoUrl);

  const startEdit = () => { setDetails(detailsOf(kitchen)); setLogo(null); setEditing(true); };
  const cancel = () => { setEditing(false); setDetails(detailsOf(kitchen)); setLogo(null); };
  const pick = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) setLogo({ file, preview: URL.createObjectURL(file) });
  };

  const save = async (event) => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    try {
      const before = detailsOf(kitchen);
      const next = { ...details, name: name.trim(), address: details.address.trim(), inChargeName: details.inChargeName.trim() };
      if (Object.keys(next).some((key) => next[key] !== before[key])) await api.put(`/inventory/godowns/${kitchen._id}`, next);
      if (logo?.file) {
        const body = new FormData();
        body.append("logo", logo.file);
        await api.post(`/inventory/godowns/${kitchen._id}/logo`, body);
      } else if (logo?.remove) {
        await api.delete(`/inventory/godowns/${kitchen._id}/logo`);
      }
      showToast("Kitchen saved", "success");
      setEditing(false);
      setLogo(null);
      onChanged();
    } catch (error) {
      showToast(errorOf(error, "Could not save. Try again."), "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!(await confirm({ title: `Delete “${kitchen.name}”?`, message: "Only a kitchen with no users, stock, usage, orders or requests can be deleted. This cannot be undone.", confirmLabel: "Delete", variant: "danger" }))) return;
    try {
      await api.delete(`/inventory/godowns/${kitchen._id}`);
      showToast("Deleted", "success");
      onChanged();
    } catch (error) {
      showToast(errorOf(error, "Could not delete it."), "error");
    }
  };

  return (
    <section className="kp-section" aria-label={`${kitchen.name} details`}>
      <div className="kp-section__head">
        <h3>Kitchen</h3>
        {!editing && (
          <span className="kp-section__actions">
            <button type="button" className="kg-chip kp-icon kp-chip--edit" onClick={startEdit} aria-label={`Edit ${kitchen.name}`} title="Edit kitchen"><Edit3 size={16} aria-hidden="true" /></button>
          </span>
        )}
      </div>

      {editing ? (
        <form className="kp-kitchen-form" onSubmit={save}>
          <label className="kp-field">
            <span>Name</span>
            <input value={name} maxLength={80} onChange={(e) => set({ name: e.target.value })} autoFocus />
          </label>
          <label className="kp-field">
            <span>Person in charge</span>
            <input value={details.inChargeName} maxLength={80} placeholder="e.g. Head cook's name" onChange={(e) => set({ inChargeName: e.target.value })} />
          </label>
          <label className="kp-field">
            <span>Kitchen phone</span>
            <input type="tel" inputMode="numeric" pattern="[0-9]*" value={details.phone} placeholder="9876543210" onChange={(e) => set({ phone: phoneInput(e.target.value) })} />
          </label>
          <label className="kp-field">
            <span>Address</span>
            <textarea rows={2} value={details.address} maxLength={200} placeholder="Where deliveries go" onChange={(e) => set({ address: e.target.value })} />
          </label>
          <div className="kp-logo">
            <span className="kp-mark kp-mark--big" aria-hidden="true">{shownLogo ? <img src={shownLogo} alt="" /> : initial(name)}</span>
            <div className="kp-logo__text">
              <strong>Logo</strong>
              <span className="kp-hint">Shown at the top of the kitchen app for everyone who signs in here.</span>
              <span className="kp-logo__buttons">
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pick} aria-label="Kitchen logo" />
                <button type="button" className="kg-chip" onClick={() => fileRef.current?.click()}><ImagePlus size={14} aria-hidden="true" /> {shownLogo ? "Change logo" : "Add logo"}</button>
                {shownLogo && <button type="button" className="kp-link kp-link--danger" onClick={() => setLogo(kitchen.logoUrl ? { remove: true } : null)}><X size={13} aria-hidden="true" /> Remove</button>}
              </span>
            </div>
          </div>
          {!kitchen.isCentralStore && (
            <DangerZone title="Delete this kitchen" action="Delete kitchen" onAction={remove} disabled={saving}
              blockedBecause={userCount > 0 ? `${userCount} ${userCount === 1 ? "person is" : "people are"} assigned here. Move them to another kitchen first (the pencil next to each person below); a kitchen with users cannot be deleted.` : ""}>
              Only a kitchen with no users, stock, usage, orders or requests can be deleted. This cannot be undone.
            </DangerZone>
          )}
          <div className="kp-form-actions">
            <button type="button" className="kg-chip kp-icon kp-chip--cancel" disabled={saving} onClick={cancel} aria-label="Cancel" title="Cancel"><X size={18} aria-hidden="true" /></button>
            <button type="submit" className="kg-chip kp-icon kp-chip--save" disabled={saving || !name.trim()} aria-label="Save" title="Save"><Check size={18} aria-hidden="true" /></button>
          </div>
        </form>
      ) : (
        <dl className="kp-facts">
          <div><dt>Type</dt><dd>{kitchen.isCentralStore ? "Central store" : "School kitchen"}</dd></div>
          <div><dt>In charge</dt><dd>{kitchen.inChargeName || <span className="kp-muted">Not given</span>}</dd></div>
          <div><dt>Phone</dt><dd>{kitchen.phone ? <a className="kp-link" href={`tel:${kitchen.phone}`}>{kitchen.phone}</a> : <span className="kp-muted">Not given</span>}</dd></div>
          <div><dt>Address</dt><dd className="kp-wrap">{kitchen.address || <span className="kp-muted">Not given</span>}</dd></div>
          <div>
            <dt>Logo</dt>
            <dd>{kitchen.logoUrl ? <span className="kp-mark kp-mark--big" aria-label="Kitchen logo"><img src={kitchen.logoUrl} alt="" /></span> : <span className="kp-muted">No logo yet: the kitchen app shows the school mark.</span>}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
