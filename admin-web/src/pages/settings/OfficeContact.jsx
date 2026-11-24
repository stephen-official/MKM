import { useEffect, useState } from "react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { Button, ErrorState, Field, LoadingState } from "../../components/ui/index.jsx";
import { formatPhone, isMobile, phoneDigits, phoneInput } from "../kitchens/kitchenUsers.js";

/* Settings › Office contact: the WhatsApp number kitchens message from "Tell the office". One number for the whole office.
   Also the delivery address the supplier sheets ask suppliers to deliver to (Anand, 2026-11-21: it replaced the Central Store's),
   printed as "Deliver to: …" at the top of every Excel and PDF export (Anand, 2026-11-24). */
export function OfficeContact() {
  const { showToast } = useToast();
  const [saved, setSaved] = useState(null); // "+91…" or "", null while loading
  const [digits, setDigits] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [address, setAddress] = useState({ saved: "", text: "" });
  const [addressBusy, setAddressBusy] = useState(false);

  const load = () => api.get("/issues/office-contact")
    .then(({ data }) => { setSaved(data.whatsapp); setDigits(phoneDigits(data.whatsapp)); setAddress({ saved: data.deliveryAddress || "", text: data.deliveryAddress || "" }); setError(""); })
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

  const saveAddress = async (event) => {
    event.preventDefault();
    setAddressBusy(true);
    try {
      const { data } = await api.put("/issues/office-contact", { deliveryAddress: address.text });
      setAddress({ saved: data.deliveryAddress, text: data.deliveryAddress });
      showToast(data.deliveryAddress ? "Delivery address saved" : "Delivery address removed", "success");
    } catch (e) {
      showToast(e?.response?.data?.message || "Could not save. Try again.", "error");
    } finally {
      setAddressBusy(false);
    }
  };

  if (error && saved === null) return <ErrorState message={error} onRetry={load} />;
  if (saved === null) return <LoadingState label="Loading…" />;
  return (
    <>
    <form onSubmit={save} className="form-grid form-grid--stack" style={{ maxWidth: 420 }} noValidate>
      <Field label="Office WhatsApp number">
        <input type="tel" inputMode="numeric" placeholder="9876543210" value={digits} onChange={(e) => { setDigits(phoneInput(e.target.value)); setProblem(""); }} aria-invalid={Boolean(problem) || undefined} />
        {problem && <span className="field__error" role="alert">{problem}</span>}
      </Field>
      <p className="page-subtitle" style={{ margin: 0 }}>{saved ? `Kitchens now message ${formatPhone(saved)}.` : "No number yet, so kitchens cannot send their issue on WhatsApp."}</p>
      <div><Button type="submit" disabled={busy || digits === phoneDigits(saved)}>{busy ? "Saving…" : "Save number"}</Button></div>
    </form>
    <form onSubmit={saveAddress} className="form-grid form-grid--stack" style={{ maxWidth: 420, marginTop: 24 }} noValidate>
      <Field label="Delivery address">
        <textarea rows={3} maxLength={300} placeholder="e.g. Montessori Campus, Kurnool" value={address.text} onChange={(e) => setAddress({ ...address, text: e.target.value })} />
      </Field>
      <p className="page-subtitle" style={{ margin: 0 }}>{address.saved ? "Printed at the top of every Excel and PDF export, and on every supplier sheet." : "No address yet, so exports and supplier sheets have no delivery address."}</p>
      <div><Button type="submit" disabled={addressBusy || address.text.trim() === address.saved}>{addressBusy ? "Saving…" : "Save address"}</Button></div>
    </form>
    </>
  );
}
