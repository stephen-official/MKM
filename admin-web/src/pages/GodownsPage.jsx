import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import * as XLSX from "xlsx";
import { Search, Trash2, Check, FileSpreadsheet, Plus, ChevronDown } from "lucide-react";
import { api } from "../api.js";
import { useToast } from "../useToast.js";
import { ALL_KITCHENS, getSelectedKitchen, useKitchenColumn, useKitchenRefetch } from "../kitchenScope.js";
import {
  PageHeader, Button, Badge, Banner, EmptyState, ErrorState, LoadingState,
  DataTable, Tabs, Modal, Field
} from "../components/ui/index.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import TableExport from "../components/TableExport.jsx";
import { stockQuantityLabel } from "./procurementPackaging.js";
import { eligibleOpeningProducts, emptyOpeningBalance, openingBalanceErrors } from "./openingBalance.js";
import { ExpiringPanel } from "./godowns/ExpiringPanel.jsx";
import { daysLeftLabel, expiringBatches } from "./godowns/expiring.js";
import { expiryKey, soonestExpiry } from "./store/storeStock.js";
import { FILTERS, batchesFor, isFilter, levelCounts, pivotKitchens, pivotLevels, rowStatus, stockValue, visibleLevels } from "./godowns/levels.js";
import { StockPivot } from "./godowns/StockPivot.jsx";

const ROW_LIMIT = 100;

const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;
const fmtQty = (value) => Number(value || 0).toLocaleString("en-IN");
const isoToday = () => new Date().toISOString().split("T")[0];
const idOf = (ref) => ref?._id || ref;
const fmtMoney = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
// One badge per row, worst first (see godowns/levels.js rowStatus).
const STATUS = {
  archived: { label: "Archived", variant: "neutral" }, expired: { label: "Expired", variant: "alert" }, out: { label: "Out of stock", variant: "alert" },
  low: { label: "Low", variant: "warn" }, expiring: { label: "Use first", variant: "warn" }, ok: { label: "In stock", variant: "success" }
};
const CHIPS = [["all", "All"], ["low", "Low"], ["out", "Out"], ["expiring", "Expiring"], ["expired", "Expired"], ["archived", "Archived"]];

export const GodownsPage = ({ canSetOpeningBalance = false }) => {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();

  const [godowns, setGodowns] = useState([]);
  const [stocks, setStocks] = useState([]);
  const [batches, setBatches] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState("levels"); // "levels" or "expiring" (the batch list)
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = isFilter(searchParams.get("filter")) ? searchParams.get("filter") : "all"; // kept in the address so a link opens a filtered view
  const showKitchen = useKitchenColumn();
  const [layout, setLayout] = useState("side"); // under All kitchens: "side" (a column per kitchen) or "list" (one long list)
  const [openRows, setOpenRows] = useState(() => new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [thresholds, setThresholds] = useState({});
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

  useEffect(() => { setShowAll(false); }, [view, filter, searchQuery, layout]);

  // Soonest expiry per kitchen and product (whole days), the chip numbers, and what the stock is worth.
  const expiry = useMemo(() => soonestExpiry(batches), [batches]);
  const rowCounts = useMemo(() => levelCounts(stocks, expiry), [stocks, expiry]);
  const value = useMemo(() => stockValue(batches), [batches]);
  // Expired or expiring within the default window, for the tab count; the panel itself lets the admin widen the window.
  const expiringCount = useMemo(() => expiringBatches(batches).length, [batches]);
  const activeStocks = useMemo(() => visibleLevels(stocks, { query: searchQuery, filter, expiry }), [stocks, searchQuery, filter, expiry]);
  const visibleStocks = showAll ? activeStocks : activeStocks.slice(0, ROW_LIMIT);
  const openingProducts = eligibleOpeningProducts(products, stocks, batches, openingForm?.godownId);
  const pivoted = showKitchen && layout === "side";
  const pivotColumns = useMemo(() => pivotKitchens(godowns), [godowns]);
  const pivotRows = useMemo(() => (pivoted ? pivotLevels(stocks, { query: searchQuery, filter, expiry }) : []), [pivoted, stocks, searchQuery, filter, expiry]);
  // Side by side, every number counts products (a row each), not kitchen-by-product rows.
  const counts = useMemo(() => (pivoted
    ? Object.fromEntries(FILTERS.map((key) => [key, pivotLevels(stocks, { filter: key, expiry }).length]))
    : rowCounts), [pivoted, stocks, expiry, rowCounts]);
  const pivotShown = showAll ? pivotRows : pivotRows.slice(0, ROW_LIMIT);
  const shownCount = pivoted ? pivotRows.length : activeStocks.length;
  const kitchenName = !showKitchen ? godowns[0]?.name || "" : "";
  const setFilter = (next) => setSearchParams((previous) => { const params = new URLSearchParams(previous); if (next === "all") params.delete("filter"); else params.set("filter", next); return params; }, { replace: true });
  const toggleRow = (id) => setOpenRows((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const saveThreshold = async (event, stock) => {
    event.preventDefault();
    const rowId = stock._id;
    const raw = thresholds[rowId];
    if (raw === undefined || raw === "") return showToast("Enter a threshold first", "error");
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return showToast("Threshold must be zero or a positive number", "error");

    setBusyRow(rowId);
    try {
      await api.post(`/procurement/godown-stocks/${rowId}/threshold`, { thresholdBaseUnit: value });
      showToast("Threshold updated", "success");
      setThresholds((prev) => {
        const next = { ...prev };
        delete next[rowId];
        return next;
      });
      await loadData();
    } catch (error) {
      showToast(errorMessage(error, "Threshold update failed"), "error");
    } finally {
      setBusyRow("");
    }
  };

  const deleteStockItem = async (stock) => {
    const name = stock.stockItemId?.name || "this item";
    const ok = await confirm({
      title: "Remove stock record",
      message: `Remove ${name} from ${stock.godownId?.name || "this godown"}? Its current quantity (${fmtQty(stock.qtyBaseUnit)}) will be lost from stock records.`,
      confirmLabel: "Remove",
      variant: "danger"
    });
    if (!ok) return;

    setBusyRow(stock._id);
    try {
      await api.delete(`/procurement/godown-stocks/${stock._id}`);
      showToast("Item removed from stock", "success");
      setStocks((prev) => prev.filter((s) => s._id !== stock._id));
    } catch (error) {
      showToast(errorMessage(error, "Failed to remove item"), "error");
    } finally {
      setBusyRow("");
    }
  };

  const writeSheet = (rows, sheetName, fileName) => {
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
    XLSX.writeFile(workbook, fileName);
    return worksheet;
  };

  // The standard Export: the same rows and columns the old "Export view" wrote, every row the filters leave.
  const exportColumns = [
    { label: "Godown", value: (it) => it.godownId?.name || "N/A" },
    { label: "Item", value: (it) => it.stockItemId?.name || "N/A" },
    { label: "Stock Group", value: (it) => it.stockItemId?.stockGroupId?.name || "General" },
    { label: "Current Qty", value: (it) => it.qtyBaseUnit, type: "number" },
    { label: "Unit", value: (it) => it.stockItemId?.unitId?.symbol || "" },
    { label: "Threshold", value: (it) => it.thresholdBaseUnit || 0, type: "number" },
    { label: "Status", value: (it) => STATUS[rowStatus(it, expiry.get(expiryKey(it)))].label },
    { label: "Use first", value: (it) => { const days = expiry.get(expiryKey(it)); return days === undefined ? "" : daysLeftLabel(days); } }
  ];

  // Side by side, the file is the same table: a column of quantity (in the product's unit) per kitchen, then Combined.
  const pivotExportColumns = [
    { label: "Product", value: (entry) => entry.name },
    { label: "Stock Group", value: (entry) => entry.group },
    { label: "Unit", value: (entry) => entry.product?.unitId?.symbol || "" },
    ...pivotColumns.map((kitchen) => ({ label: kitchen.name, type: "number", value: (entry) => entry.cells.get(String(kitchen._id))?.qtyBaseUnit ?? "" })),
    { label: "Combined", type: "number", value: (entry) => entry.total }
  ];

  const downloadMasterExcel = () => {
    if (stocks.length === 0) return showToast("No data to export", "error");

    const godownNames = [...new Set(godowns.map((g) => g.name))].sort();
    const itemMap = {};
    stocks.forEach((it) => {
      const itemId = idOf(it.stockItemId);
      if (!itemMap[itemId]) {
        itemMap[itemId] = {
          "Stock Item": it.stockItemId?.name || "Unknown Item",
          "Stock Group": it.stockItemId?.stockGroupId?.name || "General",
          Units: it.stockItemId?.unitId?.symbol || "",
          ...Object.fromEntries(godownNames.map((name) => [name, 0]))
        };
      }
      const gName = it.godownId?.name || "N/A";
      if (gName in itemMap[itemId]) itemMap[itemId][gName] = it.qtyBaseUnit;
    });

    const rows = Object.values(itemMap).map((row, index) => ({ "S.No": index + 1, ...row }));
    const worksheet = writeSheet(rows, "Master_Stock", `Master_Inventory_Pivoted_${isoToday()}.xlsx`);
    worksheet["!cols"] = [{ wch: 5 }, { wch: 25 }, { wch: 15 }, { wch: 10 }, ...godownNames.map(() => ({ wch: 15 })) ];
  };

  const switchView = (next) => {
    setView(next);
    setSearchQuery("");
  };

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
      setView("levels");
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
      <EmptyState title={searchQuery.trim() ? "No items match your search" : "No stock items in this view"}>
        {filter === "all" ? "Stock appears here once it is distributed to a kitchen." : "Nothing matches this filter."}
      </EmptyState>
    );
  } else if (pivoted) {
    body = (
      <>
        <p className="page-subtitle" style={{ marginBottom: 8 }}>Every kitchen side by side. Pick one kitchen in the side menu to change its stock.</p>
        <StockPivot products={pivotShown} kitchens={pivotColumns} expiry={expiry} />
        {!showAll && pivotRows.length > ROW_LIMIT && (
          <div style={{ display: "flex", justifyContent: "center", paddingTop: 12 }}>
            <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>Show all {pivotRows.length} products</Button>
          </div>
        )}
      </>
    );
  } else {
    body = (
      <>
        <DataTable className="table--compact">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Product</th>
              {showKitchen && <th scope="col">Kitchen</th>}
              <th scope="col">In stock</th>
              <th scope="col">Status</th>
              <th scope="col">Low-stock level</th>
              <th scope="col">Use first</th>
              <th scope="col">Value</th>
              <th scope="col"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {visibleStocks.map((it, index) => {
              const rowId = it._id;
              const unit = it.stockItemId?.unitId?.symbol || "";
              const busy = busyRow === rowId;
              const draft = thresholds[rowId] ?? "";
              const itemName = it.stockItemId?.name || "Unknown item";
              const days = expiry.get(expiryKey(it));
              const status = STATUS[rowStatus(it, days)];
              const rowValue = value.byRow.get(expiryKey(it));
              const open = openRows.has(rowId);
              const rowBatches = open ? batchesFor(batches, it) : [];
              return (
                <Fragment key={rowId}>
                  <tr>
                    <td>{index + 1}</td>
                    <td>
                      <button type="button" className="levels-name" aria-expanded={open} onClick={() => toggleRow(rowId)}>
                        <ChevronDown size={14} aria-hidden="true" className={open ? "levels-name__chevron levels-name__chevron--open" : "levels-name__chevron"} />
                        <strong>{itemName}</strong>
                      </button>
                      <div className="page-subtitle">{it.stockItemId?.stockGroupId?.name || "General"}</div>
                    </td>
                    {showKitchen && <td>{it.godownId?.name || ""}</td>}
                    <td>{stockQuantityLabel(it.qtyBaseUnit, it.stockItemId, unit)}</td>
                    <td><Badge variant={status.variant}>{status.label}</Badge></td>
                    <td>
                      <div>{Number(it.thresholdBaseUnit) > 0 ? `${fmtQty(it.thresholdBaseUnit)} ${unit}` : "Never flags"}</div>
                      <form onSubmit={(event) => saveThreshold(event, it)} style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4 }}>
                        <input
                          type="number" min="0" step="any" inputMode="decimal"
                          aria-label={`New low-stock level for ${itemName}`}
                          placeholder="Set"
                          value={draft}
                          disabled={busy}
                          onChange={(e) => setThresholds((prev) => ({ ...prev, [rowId]: e.target.value }))}
                          style={{ width: 72 }}
                        />
                        <Button
                          type="submit" size="sm" variant={draft !== "" ? "dark" : "ghost"}
                          disabled={busy || draft === ""}
                          aria-label={`Save low-stock level for ${itemName}`} title="Save low-stock level"
                        >
                          <Check size={16} /> Save
                        </Button>
                      </form>
                    </td>
                    <td>{days === undefined ? "—" : <Badge variant={days < 0 ? "alert" : days <= 7 ? "warn" : "neutral"}>{daysLeftLabel(days)}</Badge>}</td>
                    <td>{rowValue === undefined ? "—" : fmtMoney(rowValue)}</td>
                    <td>
                      <Button
                        size="sm" variant="danger" disabled={busy}
                        onClick={() => deleteStockItem(it)}
                        aria-label={`Remove ${itemName} stock record`} title="Remove stock record"
                      >
                        <Trash2 size={16} />
                      </Button>
                    </td>
                  </tr>
                  {open && (
                    <tr className="levels-batches">
                      <td colSpan={showKitchen ? 9 : 8}>
                        {rowBatches.length === 0 ? <span className="page-subtitle">No batches with stock left.</span> : (
                          <DataTable className="table--compact">
                            <thead><tr><th>Received</th><th>Expiry</th><th>Lot</th><th>Condition</th><th>Remaining</th><th>Price / unit</th></tr></thead>
                            <tbody>{rowBatches.map((batch) => <tr key={batch._id}>
                              <td>{new Date(batch.receivedAt).toLocaleDateString("en-GB")}</td>
                              <td>{batch.expiryDate ? new Date(batch.expiryDate).toLocaleDateString("en-GB") : "—"}</td>
                              <td>{batch.lotNumber || "—"}</td>
                              <td><Badge>{String(batch.condition || "unchecked").replace("_", " ")}</Badge></td>
                              <td>{fmtQty(batch.remainingQtyBaseUnit)} {unit}</td>
                              <td>{batch.unitPrice == null ? "Unpriced" : fmtMoney(batch.unitPrice)}</td>
                            </tr>)}</tbody>
                          </DataTable>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </DataTable>
        {!showAll && activeStocks.length > ROW_LIMIT && (
          <div style={{ display: "flex", justifyContent: "center", paddingTop: 12 }}>
            <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>Show all {activeStocks.length} items</Button>
          </div>
        )}
      </>
    );
  }

  const TILES = [
    ["all", "Items tracked", counts.all], ["low", "Low", counts.low], ["out", "Out", counts.out],
    ["expiring", "Expiring in 7 days", counts.expiring], ["expired", "Expired", counts.expired]
  ];
  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <PageHeader
        title="Stock Levels"
        subtitle={`What each kitchen holds${kitchenName ? ` · ${kitchenName}` : ""}. Follows the kitchen chosen in the side menu.`}
        actions={
          <>
            {canSetOpeningBalance && (
              <Button variant="primary" size="sm" onClick={openOpeningBalance} disabled={loading || godowns.length === 0}>
                <Plus size={14} /> Opening balance
              </Button>
            )}
            <Button variant="dark" size="sm" onClick={downloadMasterExcel} disabled={loading}>
              <FileSpreadsheet size={14} /> Master Excel
            </Button>
            <TableExport name="Stock levels" columns={pivoted ? pivotExportColumns : exportColumns} rows={pivoted ? pivotRows : activeStocks} disabled={loading}
              filters={[
                { label: "Kitchen", value: kitchenName },
                { label: "Show", value: CHIPS.find(([key]) => key === filter)?.[1] && filter !== "all" ? CHIPS.find(([key]) => key === filter)[1] : "" },
                { label: "Search", value: searchQuery.trim() }
              ]} />
          </>
        }
      >
        <Tabs
          label="Stock view"
          value={view}
          onChange={switchView}
          items={[
            { value: "levels", label: "Stock levels", count: counts.all },
            { value: "expiring", label: "Expiring batches", count: expiringCount }
          ]}
        />
      </PageHeader>

      {view === "expiring" ? <ExpiringPanel batches={batches} loading={loading} /> : (
        <>
          <div className="levels-tiles" role="group" aria-label="Stock at a glance">
            {TILES.map(([key, label, count]) => (
              <button key={key} type="button" className={`levels-tile levels-tile--${key}${filter === key ? " levels-tile--active" : ""}`} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                <span>{label}</span><strong>{fmtQty(count)}</strong>
              </button>
            ))}
            <div className="levels-tile levels-tile--value">
              <span>Stock value</span><strong>{fmtMoney(value.total)}</strong>
              {value.unpriced > 0 && <small>{value.unpriced} {value.unpriced === 1 ? "batch has" : "batches have"} no price</small>}
            </div>
          </div>
          {showKitchen && (
            <Tabs label="Stock layout" value={layout} onChange={setLayout} items={[{ value: "side", label: "Side by side" }, { value: "list", label: "One long list" }]} />
          )}
          <div className="levels-controls">
            <Tabs label="Stock filter" value={filter} onChange={setFilter} items={CHIPS.map(([value, label]) => ({ value, label, count: counts[value] }))} />
            <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
              <Search size={14} aria-hidden="true" style={{ position: "absolute", left: 10, color: "var(--muted-soft)" }} />
              <input
                type="search" aria-label="Search item or group" placeholder="Search item or group..."
                value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                style={{ paddingLeft: 30, width: 220 }}
              />
            </div>
          </div>
          <div style={{ paddingTop: 8 }}>
            {loadError && stocks.length > 0 && (
              <Banner variant="warn" style={{ marginBottom: 12 }}>
                Could not refresh: {loadError} <Button variant="ghost" size="sm" onClick={loadData}>Retry</Button>
              </Banner>
            )}
            {body}
          </div>
        </>
      )}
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
      {dialog}
    </div>
  );
};
