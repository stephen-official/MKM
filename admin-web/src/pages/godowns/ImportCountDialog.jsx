import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import { Check, FileSpreadsheet, Info, RotateCcw, X } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { todayInBusinessTz } from "../../businessTime.js";
import { Button, Field, Modal } from "../../components/ui/index.jsx";
import { readCountSheet } from "./stockCount.js";

const qty = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const signed = (value) => `${value > 0 ? "+" : "−"}${qty(Math.abs(value))}`;
const todayText = () => new Date(`${todayInBusinessTz()}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * Stock › Levels › Import (Anand, 2026-11-20), in the Export popup's look: export the list as Excel, type what was counted, choose
 * the file. A preview lists every change (before → counted) and anything that could not be read; nothing is saved until Save.
 * The server compares each count with the stock at that moment and saves the differences as adjustments, all or nothing.
 */
export function ImportCountDialog({ stocks, onClose, onDone }) {
  const { showToast } = useToast();
  const fileInput = useRef(null);
  const [result, setResult] = useState(null); // { fileName, changes, unchanged, problems }
  const [reason, setReason] = useState(() => `Stock count ${todayText()}`);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const choose = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // the same file can be chosen again after fixing it
    if (!file) return;
    setReading(true);
    setError("");
    try {
      const book = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const matrix = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: true, defval: "" });
      setResult({ fileName: file.name, ...readCountSheet(matrix, stocks) });
    } catch {
      setResult(null);
      setError("That file could not be opened. Choose the Excel file (.xlsx) that Export made.");
    } finally {
      setReading(false);
    }
  };

  const save = async () => {
    if (saving || !result?.changes.length || reason.trim().length < 3) return;
    setSaving(true);
    setError("");
    try {
      const { data } = await api.post("/procurement/stock-counts", {
        reason: reason.trim(),
        counts: result.changes.map(({ godownId, stockItemId, counted }) => ({ godownId, stockItemId, countedBaseUnit: counted })),
      });
      const saved = data?.changed?.length ?? result.changes.length;
      showToast(`Stock count saved: ${saved} ${saved === 1 ? "change" : "changes"}.`, "success");
      onDone();
    } catch (failure) {
      setError(failure?.response?.data?.message || "Could not save the count. Nothing was changed. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const count = result?.changes.length || 0;
  const reasonShort = reason.trim().length < 3;
  // Drawn on <body> like the Export popup.
  return createPortal(
    <Modal title="Import stock count" onClose={() => !saving && onClose()} dismissible={!saving} closeButton="right" actions={result && count > 0 ? (
      <>
        <Button variant="ghost" className="icon-tip icon-tip--up" aria-label="Cancel" data-tip="Cancel" disabled={saving} onClick={onClose}><X size={18} aria-hidden="true" /></Button>
        <Button className="icon-tip icon-tip--up" aria-label={`Save ${count} ${count === 1 ? "change" : "changes"}`} data-tip={`Save ${count} ${count === 1 ? "change" : "changes"}`} disabled={saving || reasonShort} onClick={save}><Check size={18} aria-hidden="true" /></Button>
      </>
    ) : null}>
      <div className="table-export">
        <p className="table-export__sub">Change the stock to what was counted, from the same Excel file Export makes.</p>
        <section className="table-export__filters" aria-label="How it works">
          <span className="table-export__filters-title"><Info size={14} aria-hidden="true" /> How it works</span>
          <ol className="stock-count__steps">
            <li>Export this list as <strong>Excel</strong> (the round download button).</li>
            <li>Type what you counted: in <strong>Current Qty</strong> for one kitchen, or in each kitchen&apos;s column for all kitchens. Leave a cell empty to skip it.</li>
            <li>Choose the file here, check the changes, and save.</li>
          </ol>
        </section>

        <input ref={fileInput} type="file" accept=".xlsx,.xls" hidden onChange={choose} />
        {!result ? (
          <div className="table-export__choices stock-count__choices">
            <button type="button" className="table-export__choice" disabled={reading} aria-busy={reading} onClick={() => fileInput.current?.click()}>
              <span className="table-export__glyph"><FileSpreadsheet size={22} aria-hidden="true" /></span>
              <span>
                <strong>{reading ? "Reading…" : "Choose Excel file"}</strong>
                <small>The Stock levels export, with your counts typed in.</small>
              </span>
            </button>
          </div>
        ) : (
          <>
            <div className="stock-count__file">
              <span><FileSpreadsheet size={16} aria-hidden="true" /> {result.fileName}</span>
              <Button variant="ghost" className="icon-tip icon-tip--up stock-count__again" aria-label="Choose another file" data-tip="Choose another file" disabled={saving} onClick={() => fileInput.current?.click()}><RotateCcw size={16} aria-hidden="true" /></Button>
            </div>
            <p className="table-export__hint">
              {count === 0 ? "Nothing to change: every count matches the stock." : `${count} ${count === 1 ? "change" : "changes"}`}
              {result.unchanged > 0 && ` · ${result.unchanged} already match`}
              {result.problems.length > 0 && ` · ${result.problems.length} skipped`}
            </p>
            {count > 0 && (
              <ul className="stock-count__changes" aria-label="Changes">
                {result.changes.map((change) => (
                  <li key={`${change.godownId}:${change.stockItemId}`}>
                    <span className="stock-count__what"><strong>{change.product}</strong><small>{change.kitchen}</small></span>
                    <span className="stock-count__qty">{qty(change.before)} → {qty(change.counted)} {change.unit}</span>
                    <span className={`stock-count__diff stock-count__diff--${change.change > 0 ? "up" : "down"}`}>{signed(change.change)}</span>
                  </li>
                ))}
              </ul>
            )}
            {result.problems.length > 0 && (
              <section className="stock-count__problems" aria-label="Skipped">
                <strong>Skipped</strong>
                <ul>{result.problems.map((text) => <li key={text}>{text}</li>)}</ul>
              </section>
            )}
            {count > 0 && (
              <Field label="Reason (saved with every change)">
                <input type="text" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} aria-invalid={reasonShort || undefined} />
              </Field>
            )}
          </>
        )}
        {error && <p className="table-export__empty" role="alert">{error}</p>}
      </div>
    </Modal>,
    document.body
  );
}
