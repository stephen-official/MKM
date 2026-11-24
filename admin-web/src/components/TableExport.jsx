import { useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileSpreadsheet, FileText, Filter } from "lucide-react";
import api from "../api.js";
import { Button, Modal } from "./ui/index.jsx";
import { readBlobError, saveBlob } from "../pages/executive/download.js";
import { useToast } from "../useToast.js";
import { MAX_PDF_ROWS, activeFilters, buildExcelBytes, buildPdfRequest, exportFileName } from "../tableExport.js";
import { fetchDeliveryAddress } from "../deliveryAddress.js";

/* The Export button for any list, and the popup it opens: two big choices (Excel, PDF) under the filters the file follows.
   Copied from HungerHunt's TableExport.jsx. A screen describes its table once:
     name     what the list is, for the title and file name ("Store orders")
     columns  [{ label, value: (row) => cell, type?: "number" | "money" }]
     rows     every row the filters leave, when the page already holds them all
     loadRows async () => rows, when the server pages them (every page is fetched)
     count    how many rows that will be, when rows is not given
     filters  [{ label, value }]; empty ones are left out
     fileName optional name for the file instead of `name` (e.g. the supplier's name)
     hideFilters  leave out the box listing the filters (the order popup's Export, Anand 2026-11-20)
     children optional choices drawn above the filters (e.g. what part of an order to export); the screen keeps their state
   Excel is built here; the PDF is drawn by POST /api/exports/table-pdf (the same description goes in). */

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const FORMATS = [
  { id: "xlsx", label: "Excel", Glyph: FileSpreadsheet, detail: "To sort, total or share. Opens in Excel or Google Sheets, with filter arrows on every column." },
  { id: "pdf", label: "PDF", Glyph: FileText, detail: "To read, print or send. The filters are listed at the top of the first page." }
];
const plural = (n, word) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;

function ExportDialog({ name, fileName, columns, rows, loadRows, count, filters, hideFilters, children, onClose }) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState("");
  const shown = activeFilters(filters);
  const total = rows ? rows.length : count;
  const empty = total === 0;
  const pdfTooBig = typeof total === "number" && total > MAX_PDF_ROWS;

  const run = async (format) => {
    setBusy(format.id);
    try {
      const all = rows || (await loadRows());
      const now = new Date();
      const spec = { name, columns, rows: all, filters, now };
      if (format.id === "xlsx") {
        const deliveryAddress = await fetchDeliveryAddress(); // the PDF's server reads it itself
        saveBlob(new Blob([buildExcelBytes({ ...spec, deliveryAddress })], { type: XLSX_MIME }), exportFileName(fileName || name, "xlsx", now));
      } else {
        if (all.length > MAX_PDF_ROWS) {
          showToast(`A PDF holds up to ${MAX_PDF_ROWS.toLocaleString("en-IN")} rows. This has ${all.length.toLocaleString("en-IN")}. Please use Excel.`, "error");
          return;
        }
        const res = await api.post("/exports/table-pdf", buildPdfRequest(spec), { responseType: "blob", timeout: 60_000 });
        saveBlob(res.data, exportFileName(fileName || name, "pdf", now));
      }
      showToast(`${name}: ${plural(all.length, "row")} saved as ${format.label}.`, "success");
      onClose();
    } catch (error) {
      const body = await readBlobError(error);
      showToast(body?.message || error?.response?.data?.message || `The ${format.label} file could not be made. Please try again.`, "error");
    } finally {
      setBusy("");
    }
  };

  // Drawn on <body>: the button can sit inside another popup, whose blurred backdrop would otherwise trap this one.
  return createPortal(
    <Modal title={`Export ${name.toLowerCase()}`} onClose={onClose} dismissible={!busy} closeButton="right">
      <div className="table-export">
        <p className="table-export__sub">
          {hideFilters ? (typeof total === "number" ? `${plural(total, "row")}.` : "")
            : typeof total === "number" ? `${plural(total, "row")}, every page, just as the filters show them.` : "Every page, just as the filters show them."}
        </p>
        {children}
        {!hideFilters && <section className="table-export__filters" aria-label="Filters the file follows">
          <span className="table-export__filters-title"><Filter size={14} aria-hidden="true" /> Filters</span>
          {shown.length ? (
            <ul>{shown.map((f) => <li key={`${f.label}-${f.value}`}><span>{f.label}</span> {f.value}</li>)}</ul>
          ) : <p>None. Every row is included.</p>}
        </section>}
        {empty ? (
          <p className="table-export__empty">The filters leave no rows, so there is nothing to export. Clear a filter and try again.</p>
        ) : (
          <>
            <p className="table-export__hint">Please pick the format for exporting.</p>
            <div className="table-export__choices">
              {FORMATS.map((format) => {
                const { Glyph } = format;
                const tooBig = format.id === "pdf" && pdfTooBig;
                return (
                  <button
                    key={format.id}
                    type="button"
                    className={`table-export__choice table-export__choice--${format.id}`}
                    disabled={Boolean(busy) || tooBig}
                    aria-busy={busy === format.id}
                    onClick={() => run(format)}
                  >
                    <span className="table-export__glyph"><Glyph size={22} aria-hidden="true" /></span>
                    <span>
                      <strong>{busy === format.id ? "Preparing…" : format.label}</strong>
                      <small>{tooBig ? `A PDF holds up to ${MAX_PDF_ROWS.toLocaleString("en-IN")} rows. Please use Excel for this much.` : format.detail}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </Modal>,
    document.body
  );
}

/* `iconOnly`: a round download icon whose name (label) shows on hover or focus (.icon-tip in styles.css); off by default. */
export default function TableExport({ name, fileName, columns, rows, loadRows, count, filters = [], disabled = false, label = "Export", className, iconOnly = false, hideFilters = false, children }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {iconOnly ? (
        <Button variant="ghost" className={["icon-tip", className].filter(Boolean).join(" ")} aria-label={label} data-tip={label} disabled={disabled} onClick={() => setOpen(true)}>
          <Download size={18} aria-hidden="true" />
        </Button>
      ) : (
        <Button size="sm" variant="ghost" className={className} disabled={disabled} onClick={() => setOpen(true)}>
          <Download size={14} aria-hidden="true" /> {label}
        </Button>
      )}
      {open && <ExportDialog name={name} fileName={fileName} columns={columns} rows={rows} loadRows={loadRows} count={count} filters={filters} hideFilters={hideFilters} onClose={() => setOpen(false)}>{children}</ExportDialog>}
    </>
  );
}
