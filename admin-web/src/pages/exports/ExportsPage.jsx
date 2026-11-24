import { useCallback, useEffect, useMemo, useState } from "react";
import { Clock, Download, Eye } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { useKitchenRefetch } from "../../kitchenScope.js";
import { Banner, Button, Card, DataTable, DateField, EmptyState, ErrorState, LoadingState, Modal, PageHeader, Tabs } from "../../components/ui/index.jsx";
import { readBlobError, saveBlob } from "../executive/download.js";
import { MAX_PDF_ROWS, buildExcelBytes, buildPdfRequest, exportFileName } from "../../tableExport.js";
import { fetchDeliveryAddress } from "../../deliveryAddress.js";
import { PERIODS, exportColumns, exportRows, periodRange, rangeLabel, rangeProblem } from "../transactions/transactions.js";
import { errMsg } from "../shared/format.js";
import { ALL_TYPE_KEYS, TYPES, kitchensIn, planSentence, planTotals, selectRows, typeCounts } from "./exportPlan.js";
import "./exports.css";

/* Export: one place to download the records of a period, as one file. Pick the period, tick what to include and which
   kitchens, then Preview or Download (Excel, or PDF made by our server). It reads the same rows as the Transactions page
   (GET /api/transactions), so the page, the preview and the file always agree. Laid out like HungerHunt's Export page. */

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const IST = { timeZone: "Asia/Kolkata" };
const dateOf = (iso) => new Intl.DateTimeFormat("en-IN", { ...IST, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
const timeOf = (iso) => new Intl.DateTimeFormat("en-IN", { ...IST, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const FORMAT_TABS = [{ value: "xlsx", label: "Excel" }, { value: "pdf", label: "PDF" }];
const PREVIEW_COLUMNS = [0, 2, 3, 4, 5, 8, 10, 11, 13]; // Date, Type, Reference, Kitchen(s), Status, Product, Quantity, Unit, Line value
const PREVIEW_LIMIT = 200;

export function ExportsPage() {
  const { showToast } = useToast();
  const [period, setPeriod] = useState("month");
  const [custom, setCustom] = useState(() => periodRange("month"));
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloads, setReloads] = useState(0);
  const [types, setTypes] = useState(() => new Set(ALL_TYPE_KEYS));
  const [unticked, setUnticked] = useState(() => new Set()); // kitchens left out; a kitchen new to the period starts ticked
  const [format, setFormat] = useState("xlsx");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [search, setSearch] = useState("");

  const problem = period === "custom" ? rangeProblem(custom) : null;
  const applied = useMemo(() => (period === "custom" ? custom : periodRange(period)), [period, custom]);

  useEffect(() => {
    if (problem) return undefined;
    let ignore = false;
    api.get("/transactions", { params: applied })
      .then(({ data }) => { if (!ignore) { setRows(data?.data || []); setError(""); } })
      .catch((err) => { if (!ignore) { setRows([]); setError(errMsg(err, "Couldn't load the records. Check the period and try again.")); } })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [applied, problem, reloads]);
  // The server narrows the rows to the kitchen chosen in the side menu, so choosing another reloads them.
  useKitchenRefetch(() => { setLoading(true); setReloads((n) => n + 1); });

  const counts = useMemo(() => typeCounts(rows), [rows]);
  const kitchens = useMemo(() => kitchensIn(rows), [rows]);
  const kitchenIds = useMemo(() => new Set(kitchens.filter((k) => !unticked.has(k.id)).map((k) => k.id)), [kitchens, unticked]);
  const allKitchens = kitchenIds.size === kitchens.length;
  const picked = useMemo(() => selectRows(rows, { types, kitchenIds, allKitchens }), [rows, types, kitchenIds, allKitchens]);
  const lines = useMemo(() => exportRows(picked, { dateOf, timeOf }), [picked]);
  const totals = useMemo(() => planTotals(picked), [picked]);
  const columns = useMemo(() => exportColumns(), []);
  const label = rangeLabel(applied);
  const nothingTicked = types.size === 0 || (kitchens.length > 0 && kitchenIds.size === 0);
  const pdfTooBig = lines.length > MAX_PDF_ROWS;

  const toggleType = (key) => setTypes((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const toggleKitchen = (id) => setUnticked((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const fileFilters = useCallback(() => [
    { label: "Period", value: label },
    { label: "Includes", value: types.size === TYPES.length ? "" : TYPES.filter((t) => types.has(t.key)).map((t) => t.label).join(", ") },
    { label: "Kitchens", value: allKitchens ? "" : kitchens.filter((k) => kitchenIds.has(k.id)).map((k) => k.name).join(", ") },
  ], [label, types, allKitchens, kitchens, kitchenIds]);

  const download = async () => {
    if (busy || lines.length === 0) return;
    setBusy(true);
    try {
      const now = new Date();
      const spec = { name: "Transactions", columns, rows: lines, filters: fileFilters(), now };
      if (format === "xlsx") {
        const deliveryAddress = await fetchDeliveryAddress(); // the PDF's server reads it itself
        saveBlob(new Blob([buildExcelBytes({ ...spec, deliveryAddress })], { type: XLSX_MIME }), exportFileName("Transactions", "xlsx", now));
      } else {
        if (pdfTooBig) { showToast(`A PDF holds up to ${MAX_PDF_ROWS.toLocaleString("en-IN")} lines. This has ${lines.length.toLocaleString("en-IN")}. Please use Excel.`, "error"); return; }
        const res = await api.post("/exports/table-pdf", buildPdfRequest(spec), { responseType: "blob", timeout: 60_000 });
        saveBlob(res.data, exportFileName("Transactions", "pdf", now));
      }
      showToast(`${lines.length.toLocaleString("en-IN")} lines saved as ${format === "xlsx" ? "Excel" : "PDF"}.`, "success");
      setPreview(false);
    } catch (err) {
      const body = await readBlobError(err);
      showToast(body?.message || errMsg(err, "The file could not be made. Please try again."), "error");
    } finally {
      setBusy(false);
    }
  };

  const previewLines = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return needle ? lines.filter((cells) => cells.some((cell) => String(cell).toLowerCase().includes(needle))) : lines;
  }, [lines, search]);

  return (
    <div className="exp-page">
      <PageHeader title="Export" subtitle="Download the records of a period as one file. Tick what to include, check it with Preview, then save it." />
      <Card>
        <section className="exp-block" aria-labelledby="exp-period">
          <h3 id="exp-period"><span>1</span> Period</h3>
          <Tabs label="Period" value={period} onChange={setPeriod} items={PERIODS.map((p) => ({ value: p.value, label: p.label }))} />
          {period === "custom" ? (
            <div className="exp-custom">
              <DateField aria-label="From date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
              <span aria-hidden="true">to</span>
              <DateField aria-label="Through date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
            </div>
          ) : <p className="exp-resolved"><Clock size={14} aria-hidden="true" /> {label}</p>}
          {problem && <Banner variant="warn">{problem}</Banner>}
        </section>

        {error && !rows.length ? <ErrorState message={error} onRetry={() => { setLoading(true); setReloads((n) => n + 1); }} />
          : loading && !rows.length ? <LoadingState label="Loading the period…" />
          : rows.length === 0 && !problem ? <EmptyState title="Nothing recorded in this period">Pick another period to export from.</EmptyState>
          : (
            <>
              <section className="exp-block" aria-labelledby="exp-what">
                <h3 id="exp-what"><span>2</span> What to include</h3>
                <div className="exp-columns">
                  <fieldset className="exp-list">
                    <legend>Record types <small>{types.size} of {TYPES.length}</small></legend>
                    {TYPES.map((type) => (
                      <label key={type.key} className="exp-tick">
                        <input type="checkbox" checked={types.has(type.key)} onChange={() => toggleType(type.key)} />
                        <span><strong>{type.label}</strong> <small>{counts[type.key]} · {type.detail}</small></span>
                      </label>
                    ))}
                  </fieldset>
                  <fieldset className="exp-list">
                    <legend>
                      Kitchens <small>{allKitchens ? "All" : `${kitchenIds.size} of ${kitchens.length}`}</small>
                      <span className="exp-links">
                        <button type="button" onClick={() => setUnticked(new Set())}>Select all</button>
                        <button type="button" onClick={() => setUnticked(new Set(kitchens.map((k) => k.id)))}>Clear</button>
                      </span>
                    </legend>
                    {kitchens.map((kitchen) => (
                      <label key={kitchen.id} className="exp-tick">
                        <input type="checkbox" checked={!unticked.has(kitchen.id)} onChange={() => toggleKitchen(kitchen.id)} />
                        <span><strong>{kitchen.name}</strong></span>
                      </label>
                    ))}
                  </fieldset>
                </div>
                {nothingTicked && <Banner variant="warn">Tick at least one record type and one kitchen.</Banner>}
              </section>

              <section className="exp-footer" aria-label="Export">
                <p className="exp-sentence">
                  {planSentence({ format, typeCount: types.size, typeTotal: TYPES.length, kitchenCount: kitchenIds.size, kitchenTotal: kitchens.length, period: label, records: totals.records, lines: lines.length })}
                  {format === "pdf" && pdfTooBig && <strong> A PDF holds up to {MAX_PDF_ROWS.toLocaleString("en-IN")} lines. Please use Excel for this much.</strong>}
                </p>
                <div className="exp-actions">
                  <Tabs label="File format" value={format} onChange={setFormat} items={FORMAT_TABS} />
                  <Button variant="ghost" disabled={lines.length === 0 || nothingTicked} onClick={() => { setSearch(""); setPreview(true); }}><Eye size={15} aria-hidden="true" /> Preview</Button>
                  <Button variant="success" disabled={busy || lines.length === 0 || nothingTicked || (format === "pdf" && pdfTooBig)} onClick={download}>
                    <Download size={15} aria-hidden="true" /> {busy ? "Preparing…" : `Download ${format === "xlsx" ? "XLSX" : "PDF"}`}
                  </Button>
                </div>
              </section>
            </>
          )}
      </Card>

      {preview && (
        <Modal title="Preview" onClose={() => !busy && setPreview(false)} wide closeButton="right" dismissible={!busy}
          actions={<Button variant="success" block disabled={busy || (format === "pdf" && pdfTooBig)} onClick={download}><Download size={15} aria-hidden="true" /> {busy ? "Preparing…" : `Download this ${format === "xlsx" ? "XLSX" : "PDF"}`}</Button>}>
          <p className="exp-sentence">{planSentence({ format, typeCount: types.size, typeTotal: TYPES.length, kitchenCount: kitchenIds.size, kitchenTotal: kitchens.length, period: label, records: totals.records, lines: lines.length })}</p>
          <div className="exp-tiles">
            <div><span>Records</span><strong>{totals.records.toLocaleString("en-IN")}</strong></div>
            <div><span>Lines</span><strong>{lines.length.toLocaleString("en-IN")}</strong></div>
            <div><span>Value recorded</span><strong>{money(totals.value)}</strong></div>
          </div>
          <input type="search" className="exp-search" aria-label="Search the preview" placeholder="Search the preview" value={search} onChange={(e) => setSearch(e.target.value)} />
          <p className="page-subtitle">{previewLines.length.toLocaleString("en-IN")} of {lines.length.toLocaleString("en-IN")} lines{previewLines.length > PREVIEW_LIMIT ? `, the first ${PREVIEW_LIMIT} shown` : ""}. The file holds every line.</p>
          <DataTable className="table--compact">
            <thead><tr>{PREVIEW_COLUMNS.map((index) => <th key={index} scope="col">{columns[index].label}</th>)}</tr></thead>
            <tbody>
              {previewLines.slice(0, PREVIEW_LIMIT).map((cells, row) => (
                <tr key={row}>{PREVIEW_COLUMNS.map((index) => <td key={index}>{cells[index] === "" || cells[index] == null ? "—" : String(cells[index])}</td>)}</tr>
              ))}
            </tbody>
          </DataTable>
        </Modal>
      )}
    </div>
  );
}
