import { Sparkles } from "lucide-react";
import { suggestPassword } from "./kitchenUsers.js";

/** A password box with a "Suggest" button. */
export function PasswordInput({ id, value, onChange, placeholder = "8 or more letters" }) {
  return (
    <span className="kp-password-input">
      <input id={id} type="text" autoComplete="off" spellCheck={false} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="kg-chip" onClick={() => onChange(suggestPassword())} title="Suggest an easy password"><Sparkles size={14} aria-hidden="true" /> Suggest</button>
    </span>
  );
}

/** A labelled input row. */
export function Field({ label, id, children }) {
  return <label className="kp-field" htmlFor={id}><span>{label}</span>{children}</label>;
}
