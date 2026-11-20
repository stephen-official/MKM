import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PackagePlus, ChevronDown, Upload } from "lucide-react";
import { api } from "../api.js";
import { useToast } from "../useToast.js";
import { ALL_KITCHENS, getSelectedKitchen, useKitchenColumn, useKitchenRefetch } from "../kitchenScope.js";
import {
  PageHeader, Button, Banner, EmptyState, ErrorState, LoadingState,
  DataTable, DateField, Modal, Field
} from "../components/ui/index.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import TableExport from "../components/TableExport.jsx";
import { FilterButton, StatusWords } from "../components/StatusWords.jsx";
import { useListFilters } from "../components/useListFilters.js";
import { todayInBusinessTz } from "../businessTime.js";
import { facetOptions } from "../components/listFilters.js";
import { stockQuantityLabel } from "./procurementPackaging.js";
import { eligibleOpeningProducts, emptyOpeningBalance, openingBalanceErrors } from "./openingBalance.js";
import { daysLeftLabel } from "./godowns/expiring.js";
import { expiryKey, soonestExpiry } from "./store/storeStock.js";
import { FILTERS, STATUS_TONE, batchesFor, isFilter, levelCounts, mostUsedShelf, pivotKitchens, pivotLevels, productSummary, EMPTY_DATES, datesActive, filterByDates, rowStatus, searchSuggestions, stockValue, visibleLevels } from "./godowns/levels.js";
import { ShelfBar } from "./godowns/ShelfBar.jsx";
import { KitchenBreakdown, KitchenDetails } from "./godowns/LevelDetails.jsx";
import { StockSearch } from "./godowns/StockSearch.jsx";
import { ImportCountDialog } from "./godowns/ImportCountDialog.jsx";
import { AdjustDialog } from "./godowns/AdjustDialog.jsx";
import { HistoryDialog } from "./godowns/HistoryDialog.jsx";
import { RowIcons, StockWord } from "./godowns/LevelParts.jsx";
import "./products/products.css";

const ROW_LIMIT = 100;
// One row per product (under All kitchens the list counts products, not kitchen-by-product rows).
const uniqueProducts = (rows) => [...new Map(rows.map((row) => [String(idOf(row.stockItemId)), row])).values()];
const categoryOf = (row) => row.stockItemId?.stockGroupId?.name || "General";
// "1 Nov 2026 – 7 Nov 2026" for the export's filter list ("from 1 Nov 2026" or "until …" when one end is open, "" when neither).
const dayText = (key) => new Date(`${key}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const rangeText = (from, to) => (from && to ? `${dayText(from)} – ${dayText(to)}` : from ? `from ${dayText(from)}` : to ? `until ${dayText(to)}` : "");

const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;
const fmtQty = (value) => Number(value || 0).toLocaleString("en-IN");
const isoToday = () => new Date().toISOString().split("T")[0];
const idOf = (ref) => ref?._id || ref;
const fmtMoney = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
// One status word per row, worst first (see godowns/levels.js rowStatus); its colour is STATUS_TONE.
const STATUS = {
  archived: { label: "Archived" }, expired: { label: "Expired" }, out: { label: "Out of stock" },
  low: { label: "Low" }, expiring: { label: "Use first" }, ok: { label: "In stock" }
};
// The status words in the heading (Anand's admin look, 2026-11-19): the number boxes above them were dropped as repeats.
// Each word's hint is what the filter really checks (godowns/levels.js matchesFilter, store/storeStock.js stockHealth).
const STATUS_WORDS = [
  { value: "all", label: "All", tone: "blue", hint: "Every product in stock records, except archived ones." },
  { value: "low", label: "Low", tone: "amber", hint: "Some stock left, but at or below its low-stock level. Time to order more." },
  { value: "out", label: "Out", tone: "red", hint: "Nothing left: the stock is at zero." },
  { value: "expiring", label: "Expiring", tone: "amber", hint: "A batch expires within the next 7 days. Kitchens see it as “use first”." },
  { value: "expired", label: "Expired", tone: "red", hint: "A batch is past its expiry date. Check with the kitchen whether it was used or thrown away." },
  { value: "archived", label: "Archived", tone: "grey", hint: "Products taken out of daily use. Kitchens no longer see them; past records keep them." }
];

export const GodownsPage = ({ canSetOpeningBalance = false }) => {
  const { showToast } = useToast();
  const { confirm, dialog: confirmDialog } = useConfirm();

  const [godowns, setGodowns] = useState([]);
  const [stocks, setStocks] = useState([]);
  const [batches, setBatches] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = isFilter(searchParams.get("filter")) ? searchParams.get("filter") : "all"; // kept in the address so a link opens a filtered view
  const showKitchen = useKitchenColumn();
  const [openRows, setOpenRows] = useState(() => new Set());
  const filters = useListFilters(); // the search box, kept in the address (?q=)
  const searchQuery = filters.query;
  // Ticked categories (Filters popup), kept in the address like Purchasing: none in the address = all ticked, "none" = none ticked.
  const categoriesParam = searchParams.get("group");
  // Date ranges (Filters popup), also kept in the address: ?receivedFrom=2026-11-01&expiryTo=…
  const dates = useMemo(() => Object.fromEntries(Object.keys(EMPTY_DATES).map((key) => [key, searchParams.get(key) || ""])), [searchParams]);
  const [dialog, setDialog] = useState(null); // { kind: "adjust" | "history", product, options, fixedKitchenId }
  const [importing, setImporting] = useState(false); // the Import stock count popup
  const [busyRow, setBusyRow] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [openingForm, setOpeningForm] = useState(null);
  const [openingErrors, setOpeningErrors] = useState({});
  const [savingOpening, setSavingOpening] = useState(false);
  const requestRef = useRef(0);

  const loadData = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setLoadError("");
    try {
      const [godRes, stockRes, batchRes, productRes] = await Promise.all([
        api.get("/inventory/godowns"),
        api.get("/godown-stocks"),
        api.get("/procurement/stock-batches"),
        canSetOpeningBalance ? api.get("/products") : Promise.resolve({ data: [] })
      ]);
      if (requestId !== requestRef.current) return;
      // The stock and batches came back narrowed by the server; the kitchen list (master data) is narrowed here.
      const viewing = getSelectedKitchen();
      const godownList = (Array.isArray(godRes.data) ? godRes.data : []).filter((g) => viewing === ALL_KITCHENS || g._id === viewing);
      setGodowns(godownList);
      setStocks(Array.isArray(stockRes.data) ? stockRes.data : []);
      setBatches(Array.isArray(batchRes.data) ? batchRes.data : []);
      setProducts(Array.isArray(productRes.data?.items) ? productRes.data.items : []);
    } catch (error) {
      if (requestId !== requestRef.current) return;
      const message = errorMessage(error, "Failed to load godown stock");
      setLoadError(message);
      showToast(message, "error");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [canSetOpeningBalance, showToast]);

  useEffect(() => { loadData(); }, [loadData]);
  useKitchenRefetch(loadData);

  const filterKey = JSON.stringify([filter, filters.query, categoriesParam, dates]);
  useEffect(() => { setShowAll(false); }, [filterKey]);

  // Soonest expiry per kitchen and product (whole days), the chip numbers, and what the stock is worth.
  const expiry = useMemo(() => soonestExpiry(batches), [batches]);
  // Under All kitchens the list has one row per product (tap it for each kitchen); under one kitchen, one row per stock record.
  const pivoted = showKitchen;
  // The Filters popup: one round tick per category, counted in products.
  const categoryBoxes = useMemo(() => facetOptions(pivoted ? uniqueProducts(stocks) : stocks, categoryOf)
    .sort((a, b) => a.label.localeCompare(b.label)), [stocks, pivoted]);
  const allCategories = categoryBoxes.map((box) => box.value);
  const tickedCategories = useMemo(() => {
    const names = categoryBoxes.map((box) => box.value);
    return categoriesParam === null ? names : categoriesParam === "none" ? [] : categoriesParam.split(",").filter((name) => names.includes(name));
  }, [categoryBoxes, categoriesParam]);
  const setTickedCategories = (next) => setSearchParams((previous) => {
    const params = new URLSearchParams(previous);
    if (allCategories.every((name) => next.includes(name))) params.delete("group");
    else params.set("group", next.length ? next.join(",") : "none");
    return params;
  }, { replace: true });
  const setDate = (key, day) => setSearchParams((previous) => {
    const params = new URLSearchParams(previous);
    if (day) params.set(key, day); else params.delete(key);
    return params;
  }, { replace: true });
  const clearDates = () => setSearchParams((previous) => {
    const params = new URLSearchParams(previous);
    Object.keys(EMPTY_DATES).forEach((key) => params.delete(key));
    return params;
  }, { replace: true });
  // The ticked categories and the date ranges narrow the rows first; the status words, the table and the export all follow them.
  const scoped = useMemo(() => {
    const ticked = categoriesParam === null ? stocks : stocks.filter((row) => tickedCategories.includes(categoryOf(row)));
    return filterByDates(ticked, batches, dates, (iso) => todayInBusinessTz(new Date(iso)));
  }, [stocks, categoriesParam, tickedCategories, batches, dates]);
  const rowCounts = useMemo(() => levelCounts(scoped, expiry), [scoped, expiry]);
  const value = useMemo(() => stockValue(batches), [batches]);
  const shelf = useMemo(() => mostUsedShelf(batches), [batches]);
  const activeStocks = useMemo(() => visibleLevels(scoped, { query: searchQuery, filter, expiry }), [scoped, searchQuery, filter, expiry]);
  const visibleStocks = showAll ? activeStocks : activeStocks.slice(0, ROW_LIMIT);
  const openingProducts = eligibleOpeningProducts(products, stocks, batches, openingForm?.godownId);
  const pivotColumns = useMemo(() => pivotKitchens(godowns), [godowns]);
  // Under the search box: kitchens (All kitchens only), categories and products that need attention, or matches while typing.
  const suggestions = useMemo(() => searchSuggestions(scoped, { query: searchQuery, expiry, kitchens: showKitchen }), [scoped, searchQuery, expiry, showKitchen]);
  const pivotRows = useMemo(() => (pivoted ? pivotLevels(scoped, { query: searchQuery, filter, expiry }) : []), [pivoted, scoped, searchQuery, filter, expiry]);
  // Under All kitchens every number counts products (a row each), not kitchen-by-product rows.
  const counts = useMemo(() => (pivoted
    ? Object.fromEntries(FILTERS.map((key) => [key, pivotLevels(scoped, { filter: key, expiry }).length]))
    : rowCounts), [pivoted, scoped, expiry, rowCounts]);
  const pivotShown = showAll ? pivotRows : pivotRows.slice(0, ROW_LIMIT);
  // A product's value under All kitchens: the sum over its kitchens' priced batches (undefined when none is priced).
  const valueOfRow = (row) => value.byRow.get(expiryKey(row));
  const productValue = (entry) => [...entry.cells.values()].map(valueOfRow).filter((amount) => amount !== undefined).reduce((sum, amount) => (sum ?? 0) + amount, undefined);
  const shownCount = pivoted ? pivotRows.length : activeStocks.length;
  const kitchenName = !showKitchen ? godowns[0]?.name || "" : "";
  const setFilter = (next) => setSearchParams((previous) => { const params = new URLSearchParams(previous); if (next === "all") params.delete("filter"); else params.set("filter", next); return params; }, { replace: true });
  const toggleRow = (id) => setOpenRows((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  // Adjust and History: from a row (its kitchen is known) or from an All-kitchens product (the kitchen is asked for).
  const openForRow = (kind, row) => setDialog({ kind, product: row.stockItemId, options: [row], fixedKitchenId: String(idOf(row.godownId)) });
  const openForProduct = (kind, entry) => setDialog({ kind, product: entry.product, options: [...entry.cells.values()], fixedKitchenId: "" });

  const deleteStockItem = async (stock) => {
    if (busyRow) return false; // one removal at a time
    const name = stock.stockItemId?.name || "this item";
    const ok = await confirm({
      title: "Remove stock record",
      message: `Remove ${name} from ${stock.godownId?.name || "this godown"}? Its current quantity (${fmtQty(stock.qtyBaseUnit)}) will be lost from stock records.`,
      confirmLabel: "Remove",
      variant: "danger"
    });
    if (!ok) return false;

    setBusyRow(stock._id);
    try {
      await api.delete(`/procurement/godown-stocks/${stock._id}`);
      showToast("Item removed from stock", "success");
      setStocks((prev) => prev.filter((s) => s._id !== stock._id));
      return true;
    } catch (error) {
      showToast(errorMessage(error, "Failed to remove item"), "error");
      return false;
    } finally {
      setBusyRow("");
    }
  };

  // The standard Export: every row the filters leave. Import reads this same file back (godowns/stockCount.js), so the
  // "Godown", "Item" and "Current Qty" headings, and the pivot's "Product", kitchen names and "Combined", must stay as they are.
  const exportColumns = [
    { label: "Godown", value: (it) => it.godownId?.name || "N/A" },
    { label: "Item", value: (it) => it.stockItemId?.name || "N/A" },
    { label: "Category", value: (it) => it.stockItemId?.stockGroupId?.name || "General" },
    { label: "Current Qty", value: (it) => it.qtyBaseUnit, type: "number" },
    { label: "Unit", value: (it) => it.stockItemId?.unitId?.symbol || "" },
    { label: "Threshold", value: (it) => it.thresholdBaseUnit || 0, type: "number" },
    { label: "Status", value: (it) => STATUS[rowStatus(it, expiry.get(expiryKey(it)))].label },
    { label: "Use first", value: (it) => { const days = expiry.get(expiryKey(it)); return days === undefined ? "" : daysLeftLabel(days); } }
  ];

  // Side by side, the file is the same table: a column of quantity (in the product's unit) per kitchen, then Combined.
  const pivotExportColumns = [
    { label: "Product", value: (entry) => entry.name },
    { label: "Category", value: (entry) => entry.group },
    { label: "Unit", value: (entry) => entry.product?.unitId?.symbol || "" },
    ...pivotColumns.map((kitchen) => ({ label: kitchen.name, type: "number", value: (entry) => entry.cells.get(String(kitchen._id))?.qtyBaseUnit ?? "" })),
    { label: "Combined", type: "number", value: (entry) => entry.total }
  ];

  const openOpeningBalance = () => {
    setOpeningErrors({});
    setOpeningForm(emptyOpeningBalance(godowns.length === 1 ? godowns[0]._id : ""));
  };

  const saveOpeningBalance = async (event) => {
    event.preventDefault();
    const errors = openingBalanceErrors(openingForm);
    setOpeningErrors(errors);
    if (Object.keys(errors).length) return;
    setSavingOpening(true);
    try {
      await api.post("/procurement/opening-balances", {
        ...openingForm,
        quantityBaseUnit: Number(openingForm.quantityBaseUnit),
        reason: openingForm.reason.trim(),
      });
      showToast("Opening balance recorded", "success");
      setFilter("all");
      setOpeningForm(null);
      await loadData();
    } catch (error) {
      showToast(errorMessage(error, "Opening balance failed"), "error");
    } finally {
      setSavingOpening(false);
    }
  };

  let body;
  if (loading && stocks.length === 0) {
    body = <LoadingState label="Loading stock…" />;
  } else if (loadError && stocks.length === 0) {
    body = <ErrorState message={loadError} onRetry={loadData} />;
  } else if (shownCount === 0) {
    body = (
      <EmptyState className="kg-glass products-empty" title={filters.filtered || categoriesParam !== null ? "No items match" : "No stock items in this view"}>
        {filter === "all" ? "Stock appears here once it is distributed to a kitchen." : "Nothing matches this filter."}
      </EmptyState>
    );
  } else {
    // One table for both cases (Anand, 2026-11-19). Under All kitchens: a row per product with the combined amount, its worst
    // status, soonest use-first and total value; tapping it shows each kitchen. Under one kitchen: a row per product with its
    // low-stock level; tapping it shows last received, last used and the batches in stock.
    const adjustLabel = canSetOpeningBalance ? "Adjust" : "Manage";
    const columnCount = pivoted ? 6 : 7;
    const rows = pivoted
      ? pivotShown.map((entry) => {
        const summary = productSummary(entry, expiry);
        // "Low · 2 kitchens": how many kitchens have the worst status, when more than one kitchen holds it.
        const many = entry.cells.size > 1 && !["ok", "archived"].includes(summary.status);
        return {
          id: entry.id, name: entry.name, category: entry.group,
          amount: stockQuantityLabel(entry.total, entry.product, entry.product?.unitId?.symbol || ""),
          status: summary.status,
          statusText: `${STATUS[summary.status].label}${many ? ` · ${summary.kitchens} ${summary.kitchens === 1 ? "kitchen" : "kitchens"}` : ""}`,
          days: summary.days, value: productValue(entry), shelf: undefined,
          onAdjust: () => openForProduct("adjust", entry), onHistory: () => openForProduct("history", entry),
          details: () => <KitchenBreakdown entry={entry} kitchens={pivotColumns} expiry={expiry} valueOf={valueOfRow} />,
        };
      })
      : visibleStocks.map((it) => {
        const unit = it.stockItemId?.unitId?.symbol || "";
        const days = expiry.get(expiryKey(it));
        const status = rowStatus(it, days);
        return {
          id: it._id, name: it.stockItemId?.name || "Unknown item", category: categoryOf(it),
          amount: stockQuantityLabel(it.qtyBaseUnit, it.stockItemId, unit), status, statusText: STATUS[status].label,
          level: Number(it.thresholdBaseUnit) > 0 ? `${fmtQty(it.thresholdBaseUnit)} ${unit}` : "",
          days, value: valueOfRow(it), shelf: shelf.get(expiryKey(it))?.percent,
          onAdjust: () => openForRow("adjust", it), onHistory: () => openForRow("history", it),
          details: () => <KitchenDetails row={it} batches={batchesFor(batches, it)} />,
        };
      });
    const total = pivoted ? pivotRows.length : activeStocks.length;
    body = (
      <>
        <DataTable cards className="table--compact levels-table">
          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col" className="levels-num">{pivoted ? "In stock (all kitchens)" : "In stock"}</th>
              <th scope="col">Status</th>
              {!pivoted && <th scope="col" className="levels-num">Low-stock level</th>}
              <th scope="col">Use first</th>
              <th scope="col" className="levels-num">Value</th>
              <th scope="col"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          {/* Each product is its own group (its row and, when open, the panel under it), so an open one can be raised as one card. */}
          {rows.map((row) => {
            const open = openRows.has(row.id);
            return (
              <tbody key={row.id} className={`levels-group${open ? " levels-group--open" : ""}`}>
                {/* Tapping anywhere on the row opens it; the name is the keyboard button, the icons do their own thing. */}
                <tr className={`levels-row${open ? " levels-row--open" : ""}`} onClick={() => toggleRow(row.id)}>
                  <td>
                    <button type="button" className="levels-name" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${pivoted ? "each kitchen's stock" : "details"} of ${row.name}`}>
                      <ChevronDown size={14} aria-hidden="true" className={open ? "levels-name__chevron levels-name__chevron--open" : "levels-name__chevron"} />
                      <strong>{row.name}</strong>
                    </button>
                    <div className="levels-sub">{row.category}</div>
                  </td>
                  <td className="levels-num">{row.amount}</td>
                  <td><StockWord tone={STATUS_TONE[row.status]}>{row.statusText}</StockWord></td>
                  {!pivoted && <td className="levels-num">{row.level || <span className="levels-none">Never flags</span>}</td>}
                  <td>
                    {row.days === undefined ? <span className="levels-none">—</span> : <StockWord tone={row.days < 0 ? "red" : row.days <= 7 ? "amber" : "grey"}>{daysLeftLabel(row.days)}</StockWord>}
                    <ShelfBar percent={row.shelf} />
                  </td>
                  <td className="levels-num">{row.value === undefined ? <span className="levels-none">—</span> : fmtMoney(row.value)}</td>
                  <td onClick={(event) => event.stopPropagation()}>
                    <RowIcons name={row.name} adjustLabel={adjustLabel} onAdjust={row.onAdjust} onHistory={row.onHistory} />
                  </td>
                </tr>
                {open && <tr className="levels-batches"><td colSpan={columnCount}>{row.details()}</td></tr>}
              </tbody>
            );
          })}
        </DataTable>
        {!showAll && total > ROW_LIMIT && (
          <div style={{ display: "flex", justifyContent: "center", paddingTop: 12 }}>
            <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>Show all {total} {pivoted ? "products" : "items"}</Button>
          </div>
        )}
      </>
    );
  }

  const statusLabel = STATUS_WORDS.find((word) => word.value === filter)?.label || "";
  return (
    <div className="products-shell">
      <PageHeader
        title="Stock Levels"
        subtitle={`What each kitchen holds${kitchenName ? ` · ${kitchenName}` : ""}. Follows the kitchen chosen in the side menu.`}
        actions={
          <>
          <TableExport iconOnly name="Stock levels" columns={pivoted ? pivotExportColumns : exportColumns} rows={pivoted ? pivotRows : activeStocks} disabled={loading}
              filters={[
                { label: "Kitchen", value: kitchenName },
                { label: "Show", value: filter !== "all" ? statusLabel : "" },
                { label: "Categories", value: categoriesParam === null ? "" : tickedCategories.join(", ") || "none" },
                { label: "Received", value: rangeText(dates.receivedFrom, dates.receivedTo) },
                { label: "Expiring", value: rangeText(dates.expiryFrom, dates.expiryTo) },
                { label: "Search", value: searchQuery.trim() }
              ]} />
            {/* Import replaced Master Excel (Anand, 2026-11-20): a stock count typed into the Export file. Super admin, like Adjust. */}
            {canSetOpeningBalance && (
              <Button variant="ghost" className="icon-tip" aria-label="Import stock count" data-tip="Import stock count" onClick={() => setImporting(true)} disabled={loading || stocks.length === 0}>
                <Upload size={18} aria-hidden="true" />
              </Button>
            )}
            {canSetOpeningBalance && (
              <Button className="icon-tip" aria-label="Opening balance" data-tip="Opening balance" onClick={openOpeningBalance} disabled={loading || godowns.length === 0}>
                <PackagePlus size={20} aria-hidden="true" />
              </Button>
            )}
          </>
        }
      >
        {/* Expiring (within 7 days) and Expired replace the old "Expiring batches" view (Anand, 2026-11-19). */}
        <StatusWords label="Show stock" tabs={STATUS_WORDS.map((word) => ({ ...word, count: loading && stocks.length === 0 ? undefined : counts[word.value] }))} value={filter} onChange={setFilter}>
          {categoryBoxes.length > 0 && (
            <FilterButton boxes={categoryBoxes} resetTo={allCategories} heading="Show categories" ticked={tickedCategories}
              counts={Object.fromEntries(categoryBoxes.map((box) => [box.value, box.count]))} custom={categoriesParam !== null} onChange={setTickedCategories}
              extraActive={datesActive(dates)} onReset={clearDates}
              extra={(
                <div className="lt-group levels-dates">
                  {[["received", "Received between", "receivedFrom", "receivedTo"], ["expiry", "Expiring between", "expiryFrom", "expiryTo"]].map(([key, legend, from, to]) => (
                    <div key={key}>
                      <span className="lt-legend">{legend}</span>
                      <div className="levels-dates__range">
                        <DateField aria-label={`${legend}: from`} placeholder="From" value={dates[from]} max={dates[to] || undefined} portalId="levels-date-portal" onChange={(e) => setDate(from, e.target.value)} />
                        <span aria-hidden="true">–</span>
                        <DateField aria-label={`${legend}: to`} placeholder="To" value={dates[to]} min={dates[from] || undefined} portalId="levels-date-portal" onChange={(e) => setDate(to, e.target.value)} />
                      </div>
                    </div>
                  ))}
                  <p className="levels-dates__hint">Looks at the batches still in stock.</p>
                </div>
              )} />
          )}
        </StatusWords>
      </PageHeader>

      <div className="products-page">
        <StockSearch value={filters.query} onChange={filters.setQuery} groups={suggestions} placeholder={showKitchen ? "Product, category or kitchen" : "Product or category"} />
        <p className="products-results" aria-live="polite"><strong>{shownCount}</strong> {pivoted ? (shownCount === 1 ? "product" : "products") : (shownCount === 1 ? "item" : "items")}{searchQuery.trim() ? ` matching “${searchQuery.trim()}”` : ""}</p>
        {loadError && stocks.length > 0 && (
          <Banner variant="warn">
            Could not refresh: {loadError} <Button variant="ghost" size="sm" onClick={loadData}>Retry</Button>
          </Banner>
        )}
        <div>{body}</div>
      </div>
      {openingForm && (
        <Modal title="Record opening balance" onClose={() => !savingOpening && setOpeningForm(null)} actions={(
          <>
            <Button variant="ghost" onClick={() => setOpeningForm(null)} disabled={savingOpening}>Cancel</Button>
            <Button type="submit" form="opening-balance-form" disabled={savingOpening}>{savingOpening ? "Recording…" : "Record balance"}</Button>
          </>
        )}>
          <Banner variant="warn" style={{ marginBottom: 16 }}>
            This is a one-time baseline, not a stock adjustment. It cannot be entered after this product has stock history in the kitchen.
          </Banner>
          <form id="opening-balance-form" className="product-form__grid" onSubmit={saveOpeningBalance} noValidate>
            <Field label="Kitchen">
              <select value={openingForm.godownId} onChange={(event) => setOpeningForm((form) => ({ ...form, godownId: event.target.value, stockItemId: "" }))} aria-invalid={Boolean(openingErrors.godownId) || undefined}>
                <option value="">Choose kitchen</option>
                {godowns.map((godown) => <option key={godown._id} value={godown._id}>{godown.name}</option>)}
              </select>
              {openingErrors.godownId && <span className="field__error" role="alert">{openingErrors.godownId}</span>}
            </Field>
            <Field label="Product">
              <select value={openingForm.stockItemId} onChange={(event) => setOpeningForm((form) => ({ ...form, stockItemId: event.target.value }))} aria-invalid={Boolean(openingErrors.stockItemId) || undefined}>
                <option value="">Choose priced product</option>
                {openingProducts.map((product) => <option key={product._id} value={product._id}>{product.name} · ₹{Number(product.pricePerUnit).toLocaleString("en-IN")} / {product.unit?.symbol || "unit"}</option>)}
              </select>
              {openingErrors.stockItemId && <span className="field__error" role="alert">{openingErrors.stockItemId}</span>}
              {openingForm.godownId && openingProducts.length === 0 && <span className="page-subtitle">No priced products without visible stock are available. The server also checks all historical batches.</span>}
            </Field>
            <Field label="Quantity">
              <input type="number" min="0" step="any" inputMode="decimal" value={openingForm.quantityBaseUnit} onChange={(event) => setOpeningForm((form) => ({ ...form, quantityBaseUnit: event.target.value }))} aria-invalid={Boolean(openingErrors.quantityBaseUnit) || undefined} />
              {openingErrors.quantityBaseUnit && <span className="field__error" role="alert">{openingErrors.quantityBaseUnit}</span>}
            </Field>
            <Field label="Count date">
              <input type="date" max={isoToday()} value={openingForm.effectiveDate} onChange={(event) => setOpeningForm((form) => ({ ...form, effectiveDate: event.target.value }))} aria-invalid={Boolean(openingErrors.effectiveDate) || undefined} />
              {openingErrors.effectiveDate && <span className="field__error" role="alert">{openingErrors.effectiveDate}</span>}
            </Field>
            <Field label="Reason" className="product-form__wide">
              <textarea rows="3" maxLength="500" value={openingForm.reason} onChange={(event) => setOpeningForm((form) => ({ ...form, reason: event.target.value }))} aria-invalid={Boolean(openingErrors.reason) || undefined} />
              {openingErrors.reason && <span className="field__error" role="alert">{openingErrors.reason}</span>}
            </Field>
          </form>
        </Modal>
      )}
      {dialog?.kind === "adjust" && (
        <AdjustDialog canAdjust={canSetOpeningBalance} product={dialog.product} options={dialog.options} fixedKitchenId={dialog.fixedKitchenId} onClose={() => setDialog(null)}
          onDone={() => { setDialog(null); loadData(); }}
          onRemove={async (row) => { if (await deleteStockItem(row)) setDialog(null); }} />
      )}
      {dialog?.kind === "history" && <HistoryDialog product={dialog.product} options={dialog.options} fixedKitchenId={dialog.fixedKitchenId} onClose={() => setDialog(null)} />}
      {importing && <ImportCountDialog stocks={stocks} onClose={() => setImporting(false)} onDone={() => { setImporting(false); loadData(); }} />}
      {confirmDialog}
    </div>
  );
};
