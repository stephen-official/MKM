import { useState } from "react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { Button, Field, Modal, Select } from "../../components/ui/index.jsx";
import { PasswordInput } from "../kitchens/KitchenUsers.jsx";
import { phoneInput } from "../kitchens/kitchenUsers.js";
import { isKitchenRole, isSuperAdmin } from "../../roles.js";
import { newUserErrors, newUserPayload } from "./usersList.js";

const KINDS = { user: "Kitchen staff", admin: "Admin", super_admin: "Super-admin" };

/* Users › Add user. Kitchen staff get a password straight away (many have no email inbox) and a WhatsApp number; admins get
   an email invitation to set their own password. `kitchenId` pre-picks the kitchen when the list is filtered to one. */
export function AddUserDialog({ kitchens, kitchenId = "", onClose, onAdded }) {
  const { showToast } = useToast();
  const [form, setForm] = useState({ role: "user", name: "", email: "", phone: "", password: "", godownId: kitchenId, confirmSuperAdmin: false });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((previous) => ({ ...previous, ...patch }));
  const error = (key) => errors[key] && <span className="field__error" role="alert">{errors[key]}</span>;

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const found = newUserErrors(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const { data } = await api.post("/users", newUserPayload(form));
      showToast(isKitchenRole(form.role) ? `${form.name.trim()} can now sign in` : data.inviteSent ? `Invitation sent to ${data.user.email}.` : "Account created, but the invitation email failed. Use “Send password link” to retry.", !isKitchenRole(form.role) && !data.inviteSent ? "error" : "success");
      onAdded(data.user);
    } catch (e) {
      showToast(e?.response?.data?.message || "Could not add this person.", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Add user" onClose={() => !busy && onClose()} dismissible={!busy} closeButton="right" actions={(
      <>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" form="user-add-form" disabled={busy}>{busy ? "Adding…" : "Add user"}</Button>
      </>
    )}>
      <form id="user-add-form" onSubmit={submit} className="form-grid form-grid--stack" noValidate>
        <Field label="Kind of account">
          <Select value={form.role} onChange={(e) => { set({ role: e.target.value }); setErrors({}); }}>
            {Object.entries(KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        <Field label="Name"><input value={form.name} maxLength={100} autoFocus onChange={(e) => set({ name: e.target.value })} />{error("name")}</Field>
        <Field label={isKitchenRole(form.role) ? "Login ID" : "Email"}><input type="email" value={form.email} placeholder="Their email address" onChange={(e) => set({ email: e.target.value })} />{error("email")}</Field>
        {isKitchenRole(form.role) && (
          <>
            <Field label="Kitchen">
              <Select value={form.godownId} onChange={(e) => set({ godownId: e.target.value })}>
                <option value="">Choose…</option>
                {kitchens.filter((k) => k.active !== false).map((k) => <option key={k._id} value={k._id}>{k.name}</option>)}
              </Select>
              {error("godownId")}
            </Field>
            <Field label="Password"><PasswordInput id="user-add-pw" value={form.password} onChange={(password) => set({ password })} />{error("password")}</Field>
            <Field label="WhatsApp"><input type="tel" inputMode="numeric" placeholder="9876543210" value={form.phone} onChange={(e) => set({ phone: phoneInput(e.target.value) })} />{error("phone")}<span className="page-subtitle">The 10-digit mobile number, digits only.</span></Field>
          </>
        )}
        {isSuperAdmin(form.role) && (
          <label className="checkbox">
            <input type="checkbox" checked={form.confirmSuperAdmin} onChange={(e) => set({ confirmSuperAdmin: e.target.checked })} />
            <span>This person should have full access, including user management and feature settings.{error("confirmSuperAdmin")}</span>
          </label>
        )}
        {!isKitchenRole(form.role) && <p className="exec-section__note">They will receive an email to set their password (valid 24 hours).</p>}
      </form>
    </Modal>
  );
}
