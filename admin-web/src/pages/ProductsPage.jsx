import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Archive, ArchiveRestore, Ban, Check, Download, Info, Link2, FileSpreadsheet, FileText, Loader2, Package, Plus, Search, Upload, X } from "lucide-react";
import { api } from "../api.js";
import { useKitchenRefetch } from "../kitchenScope.js";
import { useToast } from "../useToast.js";
import { downloadName, formatDateTime } from "../businessTime.js";
import { useFeatureFlags } from "../features/FeatureFlagsContext.js";
import { jobKitchen } from "../kitchenPrompt.js";
import { RequestForKitchenDialog } from "./products/RequestForKitchenDialog.jsx";
import TableExport from "../components/TableExport.jsx";
import { Badge, Banner, Button, EmptyState, ErrorState, Field, Modal, PageHeader, Select } from "../components/ui/index.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import { createRequestTracker } from "./executive/requestTracker.js";
import { ProductForm } from "./products/ProductForm.jsx";
import { emptyProductForm, formFromProduct, formatPrice, missingText, packSummary, payloadFromForm } from "./products/productForm.js";
import { foodSafetySummary } from "./products/foodSafety.js";
import { FILTER_BOXES, TAB_BOXES, boxCounts, matchesBoxes, paramFromTicks, tabFor, ticksFromParam } from "./products/productFilters.js";
import { FilterButton, StatusWords } from "../components/StatusWords.jsx";
import "./products/products.css";

// Plain words with a coloured underline when picked (Anand, 2026-11-17). "Available" = nothing missing; "Incomplete" = anything
// missing, photo and FSSAI facts included (kitchens still use those that are only missing a photo or FSSAI facts).
// Each tab is a ready-made set of the Filters boxes (productFilters.js); the list itself is filtered by the ticked boxes.
const STATUS_TABS = [
  { value: "all", label: "All", tone: "blue" },
  { value: "complete", label: "Available", tone: "green" },
  { value: "unfinished", label: "Incomplete", tone: "red" },
  { value: "archived", label: "Archived", tone: "grey" }
];
// Product requests: the same coloured, underlined words as the Products tabs (Anand, 2026-11-17). Waiting is amber (needs a decision).
const REQUEST_TABS = [
  { value: "pending", label: "Waiting", tone: "amber" },
  { value: "approved", label: "Approved", tone: "green" },
  { value: "rejected", label: "Rejected", tone: "red" },
  { value: "all", label: "All", tone: "blue" }
];
const IMPORT_ACTION = { created: "Added", updated: "Updated", error: "Needs attention" };
const SEARCH_DEBOUNCE_MS = 250;
const errorOf = (error, fallback) => error?.response?.data?.message || fallback;

const StatusBadge = ({ product }) => {
  if (product.archived) return <Badge variant="neutral">Archived</Badge>;
  if (!product.available) return <Badge variant="warn" title={missingText(product.missing)}>Hidden from kitchens</Badge>;
  return <Badge variant="success">Available</Badge>;
};

export function ProductsPage({ view = "products" }) {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();
  const { isSuperAdmin: canPrice } = useFeatureFlags();
  // The Filters boxes, kept in the address (?show=); the tabs set them.
  const [params, setParams] = useSearchParams();
  const ticked = ticksFromParam(params.get("show"));
  const setTicked = (next) => setParams((previous) => {
    const updated = new URLSearchParams(previous);
    const value = paramFromTicks(next);
    if (value === null) updated.delete("show"); else updated.set("show", value);
    return updated;
  }, { replace: true });
  const status = tabFor(ticked); // the tab these ticks match, "" for a mix of your own
  const setStatus = (tab) => setTicked([...TAB_BOXES[tab]]);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [units, setUnits] = useState([]);
  const [groups, setGroups] = useState([]);
  const [requests, setRequests] = useState(null);
  const [askingFor, setAskingFor] = useState(null); // { _id, name }: the kitchen a product is being requested for
  const [editing, setEditing] = useState(null); // { product?, request?, initial }
  const [serverErrors, setServerErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(null);
  const [linking, setLinking] = useState(null);
  const [tracker] = useState(createRequestTracker);
  const importInput = useRef(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null); // { imported, failed, results } after an import, shown row by row
  const [sheet, setSheet] = useState(""); // "export" (pick Excel or PDF) or "bulk" (Bulk add explained), "" when closed
  const [downloading, setDownloading] = useState(false);
  // Product requests: the status shown, kept in the address (?status=approved…; Waiting leaves it clean) so it survives a refresh.
  const requestStatus = REQUEST_TABS.some((tab) => tab.value === params.get("status")) ? params.get("status") : "pending";
  const setRequestStatus = (next) => setParams((previous) => {
    const updated = new URLSearchParams(previous);
    if (next === "pending") updated.delete("status"); else updated.set("status", next);
    return updated;
  }, { replace: true });
  const [requestSearch, setRequestSearch] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const loadProducts = useCallback(async () => {
    const request = tracker.start();
    try {
      const { data: next } = await api.get("/products", { params: { status: "all", q }, signal: request.signal });
      if (!request.isLatest()) return;
      setData(next);
      setLoadError("");
    } catch (error) {
      if (!request.isLatest()) return;
      setLoadError(errorOf(error, "Could not load products."));
    }
  }, [q, tracker]);

  const loadRequests = useCallback(async () => {
    try {
      const { data: rows } = await api.get("/product-requests");
      setRequests(rows);
    } catch {
      setRequests([]);
    }
  }, []);

  // The product form adds and deletes groups; it waits for this reload before choosing the new one.
  const loadGroups = useCallback(() => api.get("/inventory/stock-groups").then(({ data: rows }) => setGroups(rows)).catch(() => setGroups([])), []);
  // Custom pack names, including those added in Settings before any product uses them.
  const [savedPackNames, setSavedPackNames] = useState([]);
  const loadPackNames = useCallback(() => api.get("/products/pack-names").then(({ data: rows }) => setSavedPackNames(rows.filter((r) => !r.builtIn).map((r) => r.name))).catch(() => setSavedPackNames([])), []);

  useEffect(() => { loadProducts(); }, [loadProducts]);
  useKitchenRefetch(loadRequests); // the product list is the same for every kitchen; the requests are not
  useEffect(() => () => tracker.cancel(), [tracker]);
  useEffect(() => {
    loadRequests();
    api.get("/products/units").then(({ data: rows }) => setUnits(rows)).catch(() => setUnits([]));
    loadGroups();
    loadPackNames();
  }, [loadRequests, loadGroups, loadPackNames]);

  const openEditor = (next) => { setServerErrors({}); setEditing(next); };

  const downloadWorkbook = async (path, name) => {
    setDownloading(true);
    try {
      const response = await api.get(path, { responseType: "blob" });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url; link.download = name; link.click();
      URL.revokeObjectURL(url);
      return true;
    } catch (error) { showToast(errorOf(error, "Could not download the file."), "error"); return false; }
    finally { setDownloading(false); }
  };
  const [preparing, setPreparing] = useState(""); // which Export card was tapped ("xlsx" | "pdf"), for its "Preparing…"
  const exportAs = async (format, path, name) => { setPreparing(format); try { if (await downloadWorkbook(path, name)) setSheet(""); } finally { setPreparing(""); } };

  const importWorkbook = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".xlsx")) { showToast("Choose an Excel (.xlsx) file.", "error"); return; }
    setImporting(true);
    try {
      const form = new FormData(); form.append("file", file);
      const { data: outcome } = await api.post("/products/import", form, { headers: { "Content-Type": "multipart/form-data" } });
      setSheet("");
      setImportResult(outcome);
      if (outcome.failed) showToast(`${outcome.imported} saved; ${outcome.failed} ${outcome.failed === 1 ? "row needs" : "rows need"} attention.`, "error");
      else showToast(`${outcome.imported} product${outcome.imported === 1 ? "" : "s"} saved.`, "success");
      loadProducts();
    } catch (error) { showToast(errorOf(error, "Could not read the file."), "error"); }
    finally { setImporting(false); }
  };

  const save = async (form) => {
    setBusy(true);
    setServerErrors({});
    try {
      const body = payloadFromForm(form, { canPrice });
      if (editing.request) {
        await api.post(`/product-requests/${editing.request._id}/approve`, { product: body });
        showToast(`${body.name} added and the kitchen request approved.`, "success");
        loadRequests();
      } else if (editing.product) {
        await api.put(`/products/${editing.product._id}`, body);
        showToast(`${body.name} saved.`, "success");
      } else {
        await api.post("/products", body);
        showToast(`${body.name} added.`, "success");
      }
      setEditing(null);
      loadProducts();
    } catch (error) {
      const res = error.response?.data;
      if (res?.code === "VALIDATION") setServerErrors(res.errors || {});
      else showToast(errorOf(error, "Could not save the product."), "error");
    } finally {
      setBusy(false);
    }
  };

  // While a kitchen still holds it the server refuses (STOCK_HELD), so the popup says why instead of asking (Anand, 2026-11-17).
  const archive = async (product, kitchensHolding = 0) => {
    if (kitchensHolding > 0) {
      await confirm({
        title: `${product.name} cannot be archived yet`,
        message: `${kitchensHolding} ${kitchensHolding === 1 ? "kitchen still holds" : "kitchens still hold"} some of it. A product can be archived only when no kitchen has any left.`,
        details: ["Let the kitchens use it up, or move it to one kitchen and use it there.", "Then come back and archive it."],
        confirmLabel: "OK",
        confirmIcon: Check,
        cancel: false
      });
      return false;
    }
    const ok = await confirm({
      title: `Archive ${product.name}?`,
      message: "Archiving takes this product out of daily use. Nothing is deleted.",
      details: [
        "Kitchens no longer see it: they cannot ask for it, use it or receive it.",
        "It cannot be added to new purchase orders.",
        "Past usage, orders, transfers and reports keep it, so totals stay right.",
        "It moves to Products › Archived, where you can restore it at any time.",
        "This is noted in the Activity log with your name."
      ],
      confirmLabel: "Archive",
      confirmIcon: Archive,
      variant: "danger"
    });
    if (!ok) return false;
    try {
      await api.post(`/products/${product._id}/archive`);
      showToast(`${product.name} archived.`, "success");
      loadProducts();
      return true;
    } catch (error) {
      showToast(errorOf(error, "Could not archive."), "error");
      return false;
    }
  };

  const restore = async (product) => {
    try {
      await api.post(`/products/${product._id}/restore`);
      showToast(`${product.name} restored.`, "success");
      loadProducts();
    } catch (error) {
      showToast(errorOf(error, "Could not restore."), "error");
    }
  };

  const decide = async (path, body, message) => {
    setBusy(true);
    try {
      await api.post(path, body);
      showToast(message, "success");
      setRejecting(null);
      setLinking(null);
      loadRequests();
    } catch (error) {
      showToast(errorOf(error, "Could not update the request."), "error");
    } finally {
      setBusy(false);
    }
  };

  // The match may be under any status filter, so load the whole catalog for the choice.
  const openLinking = async (request) => {
    setLinking({ request, productId: "", options: null });
    try {
      const { data: all } = await api.get("/products");
      setLinking((prev) => prev && { ...prev, options: all.items.filter((p) => !p.archived) });
    } catch {
      setLinking((prev) => prev && { ...prev, options: [] });
    }
  };

  const counts = data?.counts || { all: 0, available: 0, incomplete: 0, fssai: 0, noPhoto: 0, archived: 0, complete: 0, unfinished: 0 };
  const loaded = data?.items || [];
  const filterCounts = boxCounts(loaded);
  const products = loaded.filter((p) => matchesBoxes(p, ticked));

  // Cards like the kitchen's Stock screen: picture banner, name and status, then the facts, then the actions as icon chips.
  const cardTone = (p) => (p.archived ? "archived" : !p.available ? "incomplete" : "ok");
  let productBody;
  if (loadError && !data) productBody = <ErrorState message={loadError} onRetry={loadProducts} />;
  else if (!data) productBody = <div className="kg-glass products-loading" role="status"><Loader2 size={18} className="animate-spin" aria-hidden="true" /> Loading products…</div>;
  else if (products.length === 0) {
    productBody = (
      <EmptyState className="kg-glass products-empty" title={q ? `No products match “${q}”` : status === "all" ? "No products yet" : "Nothing here"}
        action={status === "all" && !q ? <Button onClick={() => openEditor({ initial: emptyProductForm() })}><Plus size={14} /> Add the first product</Button> : null}>
        {q ? "Try a different search." : status === "all" ? "Every product a kitchen can hold starts here." : status ? "No products have this status." : "No products match the ticked filters."}
      </EmptyState>
    );
  } else {
    productBody = (
      <ul className="products-grid" aria-label="Products">
        {products.map((p) => (
          // Tapping the card opens Edit (Anand, 2026-11-17); Enter or Space does the same from the keyboard.
          <li key={p._id} className={`kg-glass kg-lift product-card product-card--${cardTone(p)}`} role="button" tabIndex={0} aria-label={`Edit ${p.name}`}
            onClick={() => openEditor({ product: p, initial: formFromProduct(p) })}
            onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openEditor({ product: p, initial: formFromProduct(p) }); } }}>
            <div className={`product-card__media${p.imageUrl ? " has-image" : ""}`} aria-hidden="true">
              {p.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" /> : <Package size={40} strokeWidth={1.2} />}
            </div>
            <div className="product-card__body">
              <div className="product-card__top">
                <div>
                  <p className="kg-label">{[p.itemType === "daily_use" ? "Daily use" : "Stock item", p.productCode].filter(Boolean).join(" · ")}</p>
                  <h2>{p.name}</h2>
                  <div className="product-card__badges"><StatusBadge product={p} />{p.fssaiMissing && <Badge variant="alert" title="FSSAI details missing. Open Edit and say whether it is food, veg or non-veg, and where it is kept">FSSAI <X size={12} aria-label="missing" /></Badge>}{!p.archived && !p.imageUrl && <Badge variant="alert" title="No photo. Kitchen staff pick products by their picture. Open Edit and add one.">Photo <X size={12} aria-label="missing" /></Badge>}</div>
                </div>
                <p className="product-card__price">
                  <strong>{p.pricePerUnit == null ? "Not set" : formatPrice(p.pricePerUnit)}</strong>
                  <span>{p.unit ? `per ${p.unit.symbol}` : "per unit"}</span>
                </p>
              </div>
              <dl className="product-card__facts">
                <div><dt>Category</dt><dd>{p.group?.name || <span className="product-card__none">Not set</span>}</dd></div>
                <div><dt>Unit</dt><dd>{p.unit ? (p.unit.preset ? p.unit.symbol : <Badge variant="warn" title="Not a preset unit">{p.unit.symbol}</Badge>) : <span className="product-card__none">Not set</span>}</dd></div>
                {foodSafetySummary(p) && <div><dt>Food safety</dt><dd>{foodSafetySummary(p)}</dd></div>}
                {p.brand && <div><dt>Brand</dt><dd>{p.brand}</dd></div>}
                <div><dt>Packs</dt><dd>{p.soldInPacks && p.packs.length ? <ul className="product-pack-list">{p.packs.map((pack) => <li key={pack._id}>{packSummary(pack, p.unit?.symbol)}</li>)}</ul> : <span className="product-card__none">Loose only</span>}</dd></div>
                <div><dt>Kitchens</dt><dd>{p.kitchensHolding > 0 ? `Held by ${p.kitchensHolding} ${p.kitchensHolding === 1 ? "kitchen" : "kitchens"}` : <span className="product-card__none">None hold it</span>}</dd></div>
                {!p.archived && !p.available && <div><dt>Missing</dt><dd className="product-card__missing">{missingText(p.missing)}</dd></div>}
              </dl>
              {canPrice && p.archived && (
                <div className="product-card__actions">
                  <Button size="sm" variant="ghost" onClick={(event) => { event.stopPropagation(); restore(p); }} onKeyDown={(event) => event.stopPropagation()} aria-label={`Restore ${p.name}`}><ArchiveRestore size={14} aria-hidden="true" /> Restore</Button>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  // Product requests (from kitchens): waiting ones first by default; the chips and the search narrow the list.
  const requestQuery = requestSearch.trim().toLowerCase();
  const requestCounts = { all: (requests || []).length, pending: 0, approved: 0, rejected: 0 };
  (requests || []).forEach((r) => { if (r.status in requestCounts) requestCounts[r.status] += 1; });
  // Filters › kitchens (Anand, 2026-11-17): every kitchen that has asked, ticked by default; unticking hides its requests. Kept in the
  // address (?kitchens=id,id; ?kitchens=none; all ticked leaves it clean). A request with no kitchen always shows.
  const requestKitchens = [...new Map((requests || []).filter((r) => r.kitchen).map((r) => [String(r.kitchen._id), r.kitchen.name])).entries()]
    .map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  const allKitchenIds = requestKitchens.map((k) => k.value);
  const kitchensParam = params.get("kitchens");
  const tickedKitchens = kitchensParam === null ? allKitchenIds : kitchensParam === "none" ? [] : kitchensParam.split(",").filter((id) => allKitchenIds.includes(id));
  const setTickedKitchens = (next) => setParams((previous) => {
    const updated = new URLSearchParams(previous);
    if (allKitchenIds.every((id) => next.includes(id))) updated.delete("kitchens");
    else updated.set("kitchens", next.length ? next.join(",") : "none");
    return updated;
  }, { replace: true });
  const kitchenShown = (r) => !r.kitchen || tickedKitchens.includes(String(r.kitchen._id));
  const inStatus = (r) => requestStatus === "all" || r.status === requestStatus;
  const kitchenCounts = {};
  (requests || []).filter(inStatus).forEach((r) => { if (r.kitchen) kitchenCounts[String(r.kitchen._id)] = (kitchenCounts[String(r.kitchen._id)] || 0) + 1; });
  const visibleRequests = (requests || []).filter((r) => inStatus(r) && kitchenShown(r)
    && (!requestQuery || [r.name, r.brand, r.kitchen?.name, r.requestedBy].some((text) => String(text || "").toLowerCase().includes(requestQuery))));
  const createFromRequest = (r) => openEditor({ request: r, initial: formFromProduct({ name: r.name, brand: r.brand, unitSymbol: r.unitSymbol }, { units }) });
  const requestExportColumns = [
    { label: "Product", value: (r) => r.name },
    { label: "Brand", value: (r) => r.brand || "" },
    { label: "Unit", value: (r) => r.unitSymbol || "" },
    { label: "Kitchen", value: (r) => r.kitchen?.name || "" },
    { label: "Requested by", value: (r) => r.requestedBy || "" },
    { label: "Requested", value: (r) => formatDateTime(r.createdAt) },
    { label: "Status", value: (r) => r.status },
    { label: "Note", value: (r) => r.note || "" },
    { label: "Decision", value: (r) => (r.status === "approved" ? `Approved${r.product ? ` as ${r.product.name}` : ""}` : r.status === "rejected" ? `Rejected: ${r.decisionNote || ""}` : "") },
    { label: "Decided by", value: (r) => r.decidedBy || "" }
  ];
  const requestList = visibleRequests.length === 0 ? (
    <EmptyState className="kg-glass products-empty" title={requestCounts.all === 0 ? "No product requests" : requestQuery ? `No requests match “${requestSearch.trim()}”` : requestStatus === "pending" ? "Nothing waiting" : "Nothing here"}>
      {requestCounts.all === 0 ? "Kitchens can ask for a product that is not listed yet from their stock screen." : requestQuery ? "Try a different name or kitchen." : "No requests have this status."}
    </EmptyState>
  ) : (
    <ul className="product-requests">
      {visibleRequests.map((r) => (
        <li key={r._id} className={`kg-glass product-request product-request--${r.status}${r.status === "pending" ? " kg-glass--cool" : ""}`}
          {...(r.status === "pending" ? {
            role: "button", tabIndex: 0, "aria-label": `Create a product from the request for ${r.name}`,
            onClick: () => createFromRequest(r),
            onKeyDown: (event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); createFromRequest(r); } }
          } : {})}>
          <div>
            <p className="kg-label">{r.status === "pending" ? "Waiting for a decision" : r.status}</p>
            <strong>{r.name}</strong>
            <p>{[r.kitchen?.name, r.requestedBy && `by ${r.requestedBy}`, formatDateTime(r.createdAt)].filter(Boolean).join(" · ")}</p>
            {(r.unitSymbol || r.brand) && <p>{[r.unitSymbol && `Unit: ${r.unitSymbol}`, r.brand && `Brand: ${r.brand}`].filter(Boolean).join(" · ")}</p>}
            {r.note && <p className="product-request__note">“{r.note}”</p>}
            {r.status !== "pending" && (
              <p className="product-request__decision">
                {r.status === "approved" ? `Approved${r.product ? ` as ${r.product.name}` : ""}` : `Rejected: ${r.decisionNote}`}
                {r.decidedBy && ` · ${r.decidedBy}`}
              </p>
            )}
          </div>
          {r.status === "pending" ? (
            <div className="product-request__actions" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
              <Button className="icon-tip product-request__icon" aria-label={`Create product from ${r.name}`} data-tip="Create product" onClick={() => createFromRequest(r)}><Plus size={18} aria-hidden="true" /></Button>
              <Button variant="ghost" className="icon-tip product-request__icon" aria-label={`${r.name} is already listed`} data-tip="Already listed" onClick={() => openLinking(r)}><Link2 size={18} aria-hidden="true" /></Button>
              <Button variant="danger" className="icon-tip product-request__icon" aria-label={`Reject the request for ${r.name}`} data-tip="Reject" onClick={() => setRejecting({ request: r, note: "" })}><Ban size={18} aria-hidden="true" /></Button>
            </div>
          ) : <Badge variant={r.status === "approved" ? "success" : "neutral"}>{r.status === "approved" ? "Approved" : "Rejected"}</Badge>}
        </li>
      ))}
    </ul>
  );
  const requestBody = requests === null ? <div className="kg-glass products-loading" role="status"><Loader2 size={18} className="animate-spin" aria-hidden="true" /> Loading requests…</div> : (
    <>
      <label className="ks-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Search requests" placeholder="Product, brand or kitchen" value={requestSearch} onChange={(e) => setRequestSearch(e.target.value)} />
        {requestSearch && <button type="button" aria-label="Clear search" onClick={() => setRequestSearch("")}><X size={16} aria-hidden="true" /></button>}
      </label>
      <p className="products-results" aria-live="polite"><strong>{visibleRequests.length}</strong> {visibleRequests.length === 1 ? "request" : "requests"}{requestQuery ? ` matching “${requestSearch.trim()}”` : ""}</p>
      {requestList}
    </>
  );

  return (
    <div className="products-shell">
      <PageHeader
        title={view === "products" ? "Products" : "Product requests"}
        subtitle={view === "products" ? "The master list. Every product a kitchen holds comes from here." : "Products the kitchens asked for that are not listed yet."}
        actions={view === "requests" ? (
          <>
            <TableExport iconOnly name="Product requests" columns={requestExportColumns} rows={visibleRequests} disabled={visibleRequests.length === 0}
              filters={[{ label: "Show", value: requestStatus === "all" ? "" : requestStatus }, { label: "Kitchens", value: tickedKitchens.length === allKitchenIds.length ? "" : requestKitchens.filter((k) => tickedKitchens.includes(k.value)).map((k) => k.label).join(", ") || "none" }, { label: "Search", value: requestSearch.trim() }]} />
            {canPrice && (
              // The kitchen chosen in the side menu, else ask "Which kitchen is this for?".
              <Button className="icon-tip" aria-label="Request for a kitchen" data-tip="Request for a kitchen" onClick={async () => { const kitchen = await jobKitchen(); if (kitchen) setAskingFor(kitchen); }}><Plus size={20} aria-hidden="true" /></Button>
            )}
          </>
        ) : view === "products" && (
          <>
            <input ref={importInput} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={importWorkbook} />
            {/* Icons only; the name shows on hover or keyboard focus (data-tip) and is read out by screen readers (aria-label). */}
            <Button variant="ghost" className="icon-tip" aria-label="Export" data-tip="Export" onClick={() => setSheet("export")}><Download size={18} aria-hidden="true" /></Button>
            <Button variant="ghost" className="icon-tip" aria-label="Bulk add" data-tip="Bulk add" onClick={() => setSheet("bulk")}><Upload size={18} aria-hidden="true" /></Button>
            <Button className="icon-tip" aria-label="Add product" data-tip="Add product" onClick={() => openEditor({ initial: emptyProductForm() })}><Plus size={20} aria-hidden="true" /></Button>
          </>
        )}
      >
        {/* The status tabs and Filters: in the heading, level with the buttons on the right (Anand, 2026-11-17). */}
        {view === "products" && (
          <StatusWords label="Filter by status" tabs={STATUS_TABS.map((tab) => ({ ...tab, count: counts[tab.value] ?? 0 }))} value={status} onChange={setStatus}>
            <FilterButton boxes={FILTER_BOXES} resetTo={TAB_BOXES.all} heading="Show products with" ticked={ticked} counts={filterCounts} custom={!status} onChange={setTicked} />
          </StatusWords>
        )}
        {view === "requests" && (
          <StatusWords label="Filter by status" tabs={REQUEST_TABS.map((tab) => ({ ...tab, count: requests ? requestCounts[tab.value] : undefined }))} value={requestStatus} onChange={setRequestStatus}>
            {requestKitchens.length > 0 && (
              <FilterButton boxes={requestKitchens} resetTo={allKitchenIds} heading="Show requests from" ticked={tickedKitchens} counts={kitchenCounts}
                custom={tickedKitchens.length !== allKitchenIds.length} onChange={setTickedKitchens} />
            )}
          </StatusWords>
        )}
      </PageHeader>

      <div className="products-page">
        {view === "products" ? (
          <>
            {/* No notes about missing prices or FSSAI details here: the Incomplete tab and the Filters popup show them (Anand, 2026-11-17).
                The status tabs and Filters sit in the heading, level with the buttons; the search box comes next. */}
            <label className="ks-search">
              <Search size={16} aria-hidden="true" />
              <input type="search" aria-label="Search products" placeholder="Name, brand, code or category" value={search} onChange={(e) => setSearch(e.target.value)} />
              {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={16} aria-hidden="true" /></button>}
            </label>
            <p className="products-results" aria-live="polite"><strong>{products.length}</strong> {products.length === 1 ? "product" : "products"}{q ? ` matching “${q}”` : ""}</p>
            {productBody}
          </>
        ) : requestBody}
      </div>

      {editing && (
        <ProductForm
          key={editing.product?._id || editing.request?._id || "new"}
          title={editing.request ? `Create “${editing.request.name}”` : editing.product ? `Edit ${editing.product.name}` : "Add product"}
          initial={editing.initial}
          units={units}
          groups={groups}
          onGroupsChanged={loadGroups}
          canPrice={canPrice}
          onPackTypeRemoved={() => { loadProducts(); loadPackNames(); }}
          knownPackNames={[...products.flatMap((p) => (p.packs || []).map((pack) => pack.name)), ...savedPackNames]}
          busy={busy}
          serverErrors={serverErrors}
          submitLabel={editing.request ? "Create and approve" : "Save product"}
          notice={editing.request && (
            <Banner variant="info">
              Requested by {editing.request.kitchen?.name || "a kitchen"}{editing.request.note ? `: “${editing.request.note}”.` : "."} Saving creates the product and tells the kitchen.
            </Banner>
          )}
          onCancel={() => setEditing(null)}
          onSubmit={save}
          dangerZone={canPrice && editing.product && !editing.product.archived ? {
            onArchive: async () => { if (await archive(editing.product, editing.product.kitchensHolding)) setEditing(null); }
          } : null}
        />
      )}

      {rejecting && (
        <Modal title={`Reject “${rejecting.request.name}”?`} onClose={() => !busy && setRejecting(null)} actions={(
          <>
            <Button variant="ghost" className="icon-tip icon-tip--up" aria-label="Cancel" data-tip="Cancel" disabled={busy} onClick={() => setRejecting(null)}><X size={18} aria-hidden="true" /></Button>
            <Button variant="danger" className="icon-tip icon-tip--up" aria-label="Reject request" data-tip="Reject request" disabled={busy || !rejecting.note.trim()} onClick={() => decide(`/product-requests/${rejecting.request._id}/reject`, { note: rejecting.note }, "Request rejected.")}><Ban size={18} aria-hidden="true" /></Button>
          </>
        )}>
          <Field label="Reason the kitchen will see">
            <textarea rows={3} value={rejecting.note} maxLength={300} onChange={(e) => setRejecting({ ...rejecting, note: e.target.value })} />
          </Field>
        </Modal>
      )}

      {/* Export and Bulk add in the Purchasing export popup's look (components/TableExport.jsx), Anand 2026-11-20. */}
      {sheet === "export" && (
        <Modal title="Export products" onClose={() => !downloading && setSheet("")} dismissible={!downloading} closeButton="right">
          <div className="table-export">
            <p className="table-export__sub">Every product, archived ones included, with its category, unit, packs and food safety details.</p>
            <p className="table-export__hint">Please pick the format for exporting.</p>
            <div className="table-export__choices">
              <button type="button" className="table-export__choice table-export__choice--xlsx" disabled={downloading} aria-busy={preparing === "xlsx"} onClick={() => exportAs("xlsx", "/products/export/excel", downloadName("Products", "xlsx"))}>
                <span className="table-export__glyph"><FileSpreadsheet size={22} aria-hidden="true" /></span>
                <span><strong>{preparing === "xlsx" ? "Preparing…" : "Excel"}</strong><small>To change many products: edit it, then upload it with Bulk add.</small></span>
              </button>
              <button type="button" className="table-export__choice table-export__choice--pdf" disabled={downloading} aria-busy={preparing === "pdf"} onClick={() => exportAs("pdf", "/products/export/pdf", downloadName("Products", "pdf"))}>
                <span className="table-export__glyph"><FileText size={22} aria-hidden="true" /></span>
                <span><strong>{preparing === "pdf" ? "Preparing…" : "PDF"}</strong><small>To read or print. Every column is explained at the top.</small></span>
              </button>
            </div>
          </div>
        </Modal>
      )}

      {sheet === "bulk" && (
        <Modal title="Bulk add products" onClose={() => !importing && setSheet("")} dismissible={!importing} closeButton="right">
          <div className="table-export">
            <p className="table-export__sub">Add or change many products at once from one Excel file.</p>
            <section className="table-export__filters" aria-label="How it works">
              <span className="table-export__filters-title"><Info size={14} aria-hidden="true" /> How it works</span>
              <ol className="stock-count__steps">
                <li>Download the template. To change existing products, use <strong>Export › Excel</strong> instead.</li>
                <li>Fill one row per product. Use the dropdowns; the grey line under each heading says what goes there.</li>
                <li>Upload it here. A row with a Product ID updates that product; a row without one adds a new product.</li>
              </ol>
            </section>
            <div className="table-export__choices">
              <button type="button" className="table-export__choice table-export__choice--pdf" disabled={downloading || importing} aria-busy={downloading} onClick={() => downloadWorkbook("/products/import-template", downloadName("Products-template", "xlsx"))}>
                <span className="table-export__glyph"><Download size={22} aria-hidden="true" /></span>
                <span><strong>{downloading ? "Preparing…" : "Download template"}</strong><small>An empty sheet with the right headings and dropdowns.</small></span>
              </button>
              <button type="button" className="table-export__choice table-export__choice--xlsx" disabled={importing || downloading} aria-busy={importing} onClick={() => importInput.current?.click()}>
                <span className="table-export__glyph"><Upload size={22} aria-hidden="true" /></span>
                <span><strong>{importing ? "Uploading…" : "Choose file"}</strong><small>The filled-in template, or an Excel export you edited.</small></span>
              </button>
            </div>
          </div>
        </Modal>
      )}

      {importResult && (
        <Modal title="Bulk add finished" onClose={() => setImportResult(null)} wide actions={<Button onClick={() => setImportResult(null)}>Close</Button>}>
          <p className="product-form__hint">
            {importResult.imported} {importResult.imported === 1 ? "row" : "rows"} saved, {importResult.failed} {importResult.failed === 1 ? "row needs" : "rows need"} attention.
            {importResult.failed > 0 && " Fix those rows in the file and upload it again; the rows that went through are already saved."}
          </p>
          <ul className="import-results" aria-label="Import results">
            {[...importResult.results].sort((a, b) => Number(b.action === "error") - Number(a.action === "error") || a.row - b.row).map((row) => (
              <li key={row.row} className={`kg-row import-result import-result--${row.action}`}>
                <span className="import-result__row">Row {row.row}</span>
                <strong>{IMPORT_ACTION[row.action] || row.action}</strong>
                <span className="import-result__text">{row.action === "error" ? row.message : row.name}</span>
              </li>
            ))}
            {importResult.results.length === 0 && <li className="kg-row import-result"><span className="import-result__text">The file had no product rows.</span></li>}
          </ul>
        </Modal>
      )}

      {linking && (
        <Modal title={`“${linking.request.name}” is already listed`} onClose={() => !busy && setLinking(null)} actions={(
          <>
            <Button variant="ghost" className="icon-tip icon-tip--up" aria-label="Cancel" data-tip="Cancel" disabled={busy} onClick={() => setLinking(null)}><X size={18} aria-hidden="true" /></Button>
            <Button className="icon-tip icon-tip--up" aria-label="Approve" data-tip="Approve" disabled={busy || !linking.productId} onClick={() => decide(`/product-requests/${linking.request._id}/approve`, { existingProductId: linking.productId }, "Request approved.")}><Check size={18} aria-hidden="true" /></Button>
          </>
        )}>
          <Field label="Matching product">
            <Select value={linking.productId} onChange={(e) => setLinking({ ...linking, productId: e.target.value })}>
              <option value="">Choose…</option>
              {(linking.options || []).map((p) => <option key={p._id} value={p._id}>{p.name}{p.unit ? ` (${p.unit.symbol})` : ""}</option>)}
            </Select>
          </Field>
          <p className="product-form__hint">The kitchen is told the product is available as this one.</p>
        </Modal>
      )}
      {askingFor && <RequestForKitchenDialog kitchen={askingFor} units={units} onClose={() => setAskingFor(null)} onDone={() => { setAskingFor(null); loadRequests(); }} />}
      {dialog}
    </div>
  );
}

