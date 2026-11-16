import { useState } from "react";
import { Copy, Eye, EyeOff } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { Button, Field, Modal, Select } from "../../components/ui/index.jsx";
import { isKitchenRole } from "../../roles.js";
import { PasswordInput } from "../kitchens/KitchenUsers.jsx";
import { isMobile, phoneDigits, phoneInput } from "../kitchens/kitchenUsers.js";
import { needsSuperAdminConfirm, patchFromForm, validateUserForm } from "./userForm.js";
import { MIN_PASSWORD } from "./usersList.js";

const ROLE_LABEL = { user: "Kitchen user", admin: "Admin", super_admin: "Super-admin" };
const errorOf = (error, fallback) => error?.response?.data?.message || fallback;

/* Users › Edit. Everything about one person in one place: name, Login ID, WhatsApp, role, kitchen, and whether the
   account is on; for kitchen staff the password (shown on request, or set a new one), for admins a password link by email.
   The server keeps the guards: you cannot change your own role or switch yourself off, and one super admin must remain. */
export function UserEditDialog({ user, kitchens, isSelf, onClose, onSaved }) {
  const { showToast } = useToast();
  const [form, setForm] = useState({ name: user.name, email: user.email, phone: phoneDigits(user.phone), role: user.role, godownId: user.godownId || "", active: user.active, confirmSuperAdmin: false });
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((previous) => ({ ...previous, ...patch }));
  const kitchenRole = isKitchenRole(form.role);
  const error = (key) => errors[key] && <span className="field__error" role="alert">{errors[key]}</span>;

  const run = async (work) => {
    setBusy(true);
    try { return await work(); } catch (e) { showToast(errorOf(e, "That did not work. Try again."), "error"); return undefined; } finally { setBusy(false); }
  };
  const show = () => run(async () => { const { data } = await api.get(`/users/${user._id}/password`); setShown(data.password); });
  const copy = async () => {
    try { await navigator.clipboard.writeText(shown); showToast("Password copied", "success"); } catch { showToast("Could not copy. Select it and copy by hand.", "error"); }
  };
  const sendLink = () => run(async () => {
    const { data } = await api.post(`/users/${user._id}/send-reset`);
    showToast(data.sent ? `Password link sent to ${user.email}.` : "The email could not be sent.", data.sent ? "success" : "error");
  });

  const save = async (event) => {
    event.preventDefault();
    const found = validateUserForm({ ...form, email: form.email, confirmSuperAdmin: needsSuperAdminConfirm(user, form) ? form.confirmSuperAdmin : true });
    if (kitchenRole && !(isMobile(form.phone) || (form.phone === "" && !user.phone))) found.phone = "Enter the 10-digit WhatsApp number.";
    if (password && password.length < MIN_PASSWORD) found.password = `The new password needs at least ${MIN_PASSWORD} characters, or leave it blank.`;
    setErrors(found);
    if (Object.keys(found).length) return;
    const body = patchFromForm(user, form);
    if (form.email.trim().toLowerCase() !== user.email) body.email = form.email.trim();
    if (form.phone !== phoneDigits(user.phone)) body.phone = form.phone;
    const changed = Object.keys(body).length > 1;
    const ok = await run(async () => {
      if (changed) await api.patch(`/users/${user._id}`, body);
      if (password) await api.post(`/users/${user._id}/password`, { password });
      return true;
    });
    if (!ok) { if (changed) onSaved(); return; }
    const moved = kitchenRole && String(form.godownId) !== String(user.godownId || "");
    showToast(moved ? "Saved. They are signed out and sign in again at the new kitchen." : password ? "Saved. Their phone is signed out; they sign in with the new password." : "Saved", "success");
    onSaved();
  };

  return (
    <Modal title={`Edit ${user.name}`} onClose={() => !busy && onClose()} dismissible={!busy} closeButton="right" actions={(
      <>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" form="user-edit-form" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
      </>
    )}>
      <form id="user-edit-form" onSubmit={save} className="form-grid form-grid--stack" noValidate>
        <Field label="Name"><input value={form.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} />{error("name")}</Field>
        <Field label="Login ID (email)"><input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} />{error("email")}</Field>
        <Field label="WhatsApp"><input type="tel" inputMode="numeric" placeholder="9876543210" value={form.phone} onChange={(e) => set({ phone: phoneInput(e.target.value) })} />{error("phone")}</Field>
        <Field label="Role">
          <Select value={form.role} disabled={isSelf} onChange={(e) => set({ role: e.target.value })}>
            {Object.entries(ROLE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        {isSelf && <p className="exec-section__note">This is your own account, so you cannot change your role or switch it off.</p>}
        {kitchenRole && (
          <Field label="Kitchen">
            <Select value={form.godownId || ""} onChange={(e) => set({ godownId: e.target.value })}>
              <option value="">Choose…</option>
              {kitchens.filter((k) => k.active !== false || String(k._id) === String(form.godownId)).map((k) => <option key={k._id} value={k._id}>{k.name}</option>)}
            </Select>
            {error("godownId")}
            {String(form.godownId) !== String(user.godownId || "") && isKitchenRole(user.role) && <small className="kp-hint">Moving signs them out; they sign in again and see the new kitchen.</small>}
          </Field>
        )}
        {needsSuperAdminConfirm(user, form) && (
          <label className="checkbox">
            <input type="checkbox" checked={!!form.confirmSuperAdmin} onChange={(e) => set({ confirmSuperAdmin: e.target.checked })} />
            <span>This person should have full access, including user management and feature settings.{error("confirmSuperAdmin")}</span>
          </label>
        )}
        <label className="checkbox">
          <input type="checkbox" checked={form.active} disabled={isSelf} onChange={(e) => set({ active: e.target.checked })} />
          <span>Account is on<small style={{ display: "block", color: "var(--muted)" }}>Untick to switch it off: they are signed out and cannot sign in. Their records stay.</small></span>
        </label>
        {isKitchenRole(user.role) ? (
          <section className="adjust-extra" aria-label="Password">
            <h3>Password</h3>
            {shown !== null ? (
              <p style={{ margin: 0, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <code className="kp-user__secret">{shown}</code>
                <button type="button" className="kp-link" onClick={copy}><Copy size={13} aria-hidden="true" /> Copy</button>
                <button type="button" className="kp-link" onClick={() => setShown(null)}><EyeOff size={13} aria-hidden="true" /> Hide</button>
              </p>
            ) : user.passwordViewable ? (
              <p style={{ margin: 0 }}><span aria-label="Password hidden">••••••••</span> <button type="button" className="kp-link" disabled={busy} onClick={show}><Eye size={13} aria-hidden="true" /> Show</button></p>
            ) : <p className="page-subtitle" style={{ margin: 0 }}>Chosen by them, so it can't be shown. Set a new one to see it.</p>}
            <Field label="New password"><PasswordInput id="user-edit-pw" value={password} onChange={setPassword} placeholder="Leave blank to keep it" />{error("password")}</Field>
          </section>
        ) : (
          <section className="adjust-extra" aria-label="Password">
            <h3>Password</h3>
            <p className="page-subtitle" style={{ margin: 0 }}>Admins set their own password. Send them a link by email.</p>
            <div><Button size="sm" variant="ghost" type="button" disabled={busy || !user.active} onClick={sendLink}>Send password link</Button></div>
          </section>
        )}
      </form>
    </Modal>
  );
}
