import { useEffect, useState } from "react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { Button, ErrorState, Field, LoadingState } from "../../components/ui/index.jsx";
import { formatPhone, isMobile, phoneDigits, phoneInput } from "../kitchens/kitchenUsers.js";

/* Settings › Office contact: the WhatsApp number kitchens message from "Tell the office". One number for the whole office. */
export function OfficeContact() {
  const { showToast } = useToast();
  const [saved, setSaved] = useState(null); // "+91…" or "", null while loading
  const [digits, setDigits] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const load = () => api.get("/issues/office-contact")
    .then(({ data }) => { setSaved(data.whatsapp); setDigits(phoneDigits(data.whatsapp)); setError(""); })
    .catch((e) => setError(e?.response?.data?.message || "Could not load the office number."));
  useEffect(() => { load(); }, []);

  const save = async (event) => {
    event.preventDefault();
    if (digits !== "" && !isMobile(digits)) return setProblem("Enter the 10-digit mobile number, or leave it empty to remove it.");
    setProblem("");
    setBusy(true);
    try {
      const { data } = await api.put("/issues/office-contact", { whatsapp: digits });
      setSaved(data.whatsapp);
      showToast(data.whatsapp ? "Office number saved" : "Office number removed", "success");
    } catch (e) {
      showToast(e?.response?.data?.message || "Could not save. Try again.", "error");
    } finally {
      setBusy(false);
    }
  };

  if (error && saved === null) return <ErrorState message={error} onRetry={load} />;
  if (saved === null) return <LoadingState label="Loading…" />;
  return (
    <form onSubmit={save} className="form-grid form-grid--stack" style={{ maxWidth: 420 }} noValidate>
      <Field label="Office WhatsApp number">
        <input type="tel" inputMode="numeric" placeholder="9876543210" value={digits} onChange={(e) => { setDigits(phoneInput(e.target.value)); setProblem(""); }} aria-invalid={Boolean(problem) || undefined} />
        {problem && <span className="field__error" role="alert">{problem}</span>}
      </Field>
      <p className="page-subtitle" style={{ margin: 0 }}>{saved ? `Kitchens now message ${formatPhone(saved)}.` : "No number yet, so kitchens cannot send their issue on WhatsApp."}</p>
      <div><Button type="submit" disabled={busy || digits === phoneDigits(saved)}>{busy ? "Saving…" : "Save number"}</Button></div>
    </form>
  );
}
