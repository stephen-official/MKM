import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import { Check, FileSpreadsheet, Info, RotateCcw, X } from "lucide-react";
import { Button, Modal } from "../../components/ui/index.jsx";
import { readPriceSheet, rupees } from "./purchasing.js";

/**
 * Purchasing › Bought › Import prices (Anand, 2026-11-20), in the Stock count import's look: export the order as Excel, type the
 * prices (per kg, litre or piece), choose the file. Only the Item and Price columns are read. A preview lists every change and
 * anything that could not be read; nothing is saved until ✓. Saving fills in the prices on the order; approving stays a
 * separate step in the order popup.
 */
export function PriceImportDialog({ order, current, onApply, onClose }) {
  const fileInput = useRef(null);
  const [result, setResult] = useState(null); // { fileName, changes, unchanged, problems }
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
      setResult({ fileName: file.name, ...readPriceSheet(matrix, order, current) });
    } catch {
      setResult(null);
      setError("That file could not be opened. Choose the Excel file (.xlsx) that Export made.");
    } finally {
      setReading(false);
    }
  };

  const save = async () => {
    if (saving || !result?.changes.length) return;
    setSaving(true);
    try {
      if (await onApply(result.changes)) onClose();
    } finally {
      setSaving(false);
    }
  };

  const count = result?.changes.length || 0;
  const label = `Fill in ${count} ${count === 1 ? "price" : "prices"}`;
  return createPortal(
    <Modal title="Import prices" onClose={() => !saving && onClose()} dismissible={!saving} closeButton="right" actions={result && count > 0 ? (
      <>
        <Button variant="ghost" className="icon-tip icon-tip--up icon-accent icon-accent--no" aria-label="Cancel" data-tip="Cancel" disabled={saving} onClick={onClose}><X size={18} aria-hidden="true" /></Button>
        <Button variant="ghost" className="icon-tip icon-tip--up icon-accent icon-accent--ok" aria-label={label} data-tip={label} disabled={saving} onClick={save}><Check size={18} aria-hidden="true" /></Button>
      </>
    ) : null}>
      <div className="table-export">
        <p className="table-export__sub">Fill in this order&apos;s prices from the Excel file Export makes.</p>
        <section className="table-export__filters" aria-label="How it works">
          <span className="table-export__filters-title"><Info size={14} aria-hidden="true" /> How it works</span>
          <ol className="stock-count__steps">
            <li>Export the order as <strong>Excel</strong> (the round download button).</li>
            <li>Type each item&apos;s price in <strong>Price</strong>, per kg, litre or piece. Leave a price empty to skip it. Other columns are not read.</li>
            <li>Choose the file here, check the prices, and fill them in. Then approve the prices in the order.</li>
          </ol>
        </section>

        <input ref={fileInput} type="file" accept=".xlsx,.xls" hidden onChange={choose} />
        {!result ? (
          <div className="table-export__choices stock-count__choices">
            <button type="button" className="table-export__choice" disabled={reading} aria-busy={reading} onClick={() => fileInput.current?.click()}>
              <span className="table-export__glyph"><FileSpreadsheet size={22} aria-hidden="true" /></span>
              <span>
                <strong>{reading ? "Reading…" : "Choose Excel file"}</strong>
                <small>This order&apos;s export, with the prices typed in.</small>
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
              {count === 0 ? "Nothing to change: every price matches the order." : `${count} ${count === 1 ? "price" : "prices"} to fill in`}
              {result.unchanged > 0 && ` · ${result.unchanged} already match`}
              {result.problems.length > 0 && ` · ${result.problems.length} skipped`}
            </p>
            {count > 0 && (
              <ul className="stock-count__changes" aria-label="Prices">
                {result.changes.map((change) => (
                  <li key={change.productId}>
                    <span className="stock-count__what"><strong>{change.item}</strong><small>per {change.unit || "unit"}</small></span>
                    <span className="stock-count__qty">{change.before ? `${rupees(change.before)} → ` : ""}{rupees(change.price)}</span>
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
          </>
        )}
        {error && <p className="table-export__empty" role="alert">{error}</p>}
      </div>
    </Modal>,
    document.body
  );
}
