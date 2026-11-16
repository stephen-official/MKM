import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { Search, Trash2, Check, FileSpreadsheet, Plus } from "lucide-react";
import { api } from "../api.js";
import { useToast } from "../useToast.js";
import { ALL_KITCHENS, getSelectedKitchen, useKitchenRefetch } from "../kitchenScope.js";
import {
  PageHeader, Button, Badge, Banner, EmptyState, ErrorState, LoadingState,
  DataTable, Tabs, SplitView, RailList, RailItem, DetailPanel, Meta, Modal, Field
} from "../components/ui/index.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import TableExport from "../components/TableExport.jsx";
import { stockQuantityLabel } from "./procurementPackaging.js";
import { eligibleOpeningProducts, emptyOpeningBalance, openingBalanceErrors } from "./openingBalance.js";
import { ExpiringPanel } from "./godowns/ExpiringPanel.jsx";
import { expiringBatches } from "./godowns/expiring.js";

const ROW_LIMIT = 100;

const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;
const fmtQty = (value) => Number(value || 0).toLocaleString("en-IN");
const isoToday = () => new Date().toISOString().split("T")[0];
const idOf = (ref) => ref?._id || ref;
const isLow = (stock) => Number(stock.qtyBaseUnit) <= Number(stock.thresholdBaseUnit || 0);

export const GodownsPage = ({ canSetOpeningBalance = false }) => {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();

  const [godowns, setGodowns] = useState([]);
  const [stocks, setStocks] = useState([]);
  const [batches, setBatches] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [viewMode, setViewMode] = useState("all");
  const [selectedGodownId, setSelectedGodownId] = useState(null);
  const [lowGodownId, setLowGodownId] = useState("");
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
      setSelectedGodownId((current) =>
        godownList.some((g) => g._id === current) ? current : godownList[0]?._id || null
      );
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

  useEffect(() => { setShowAll(false); }, [viewMode, selectedGodownId, lowGodownId, searchQuery]);

  const lowStocks = useMemo(() => stocks.filter(isLow), [stocks]);
  // Expired or expiring within the default window, for the tab count; the panel itself lets the admin widen the window.
  const expiringCount = useMemo(() => expiringBatches(batches).length, [batches]);

  const countsByGodown = useMemo(() => {
    const total = {};
    const low = {};
    stocks.forEach((s) => {
      const id = idOf(s.godownId);
      total[id] = (total[id] || 0) + 1;
      if (isLow(s)) low[id] = (low[id] || 0) + 1;
    });
    return { total, low };
  }, [stocks]);

  const activeStocks = useMemo(() => {
    let list = viewMode === "low-stock"
      ? lowStocks.filter((s) => !lowGodownId || idOf(s.godownId) === lowGodownId)
      : stocks.filter((s) => idOf(s.godownId) === selectedGodownId);

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((s) =>
        (s.stockItemId?.name || "").toLowerCase().includes(q) ||
        (s.stockItemId?.stockGroupId?.name || "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [stocks, lowStocks, selectedGodownId, lowGodownId, viewMode, searchQuery]);

  const visibleStocks = showAll ? activeStocks : activeStocks.slice(0, ROW_LIMIT);
  const activeBatches = batches.filter((batch) => idOf(batch.godownId) === selectedGodownId);
  const openingProducts = eligibleOpeningProducts(products, stocks, batches, openingForm?.godownId);

  const currentGodown = godowns.find((g) => g._id === (viewMode === "low-stock" ? lowGodownId : selectedGodownId));
  const detailTitle = viewMode === "low-stock"
    ? (currentGodown ? `Low stock: ${currentGodown.name}` : "Low stock alerts")
    : currentGodown?.name || "Select a godown";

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
    { label: "Status", value: (it) => (isLow(it) ? "LOW" : "OK") }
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

  const switchMode = (mode) => {
    setViewMode(mode);
    setSearchQuery("");
  };

  const openOpeningBalance = () => {
    setOpeningErrors({});
    setOpeningForm(emptyOpeningBalance(selectedGodownId || godowns[0]?._id || ""));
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
      setSelectedGodownId(openingForm.godownId);
      setViewMode("all");
      setOpeningForm(null);
      await loadData();
    } catch (error) {
      showToast(errorMessage(error, "Opening balance failed"), "error");
    } finally {
      setSavingOpening(false);
    }
  };

  const rail = viewMode === "low-stock" ? (
    <RailList
      title="Critical stock"
      count={lowStocks.length}
      loading={loading && godowns.length === 0}
      empty={<EmptyState title="Nothing is running low" />}
    >
      {lowStocks.length > 0 && (
        <RailItem active={!lowGodownId} onClick={() => setLowGodownId("")}>
          <strong>All godowns</strong>
          <div className="page-subtitle">{lowStocks.length} items low</div>
        </RailItem>
      )}
      {lowStocks.length > 0 && godowns.filter((g) => countsByGodown.low[g._id]).map((g) => (
        <RailItem key={g._id} active={lowGodownId === g._id} onClick={() => setLowGodownId(g._id)}>
          <strong>{g.name}</strong>
          <div className="page-subtitle">{countsByGodown.low[g._id]} items low</div>
        </RailItem>
      ))}
    </RailList>
  ) : (
    <RailList
      title="Godown locations"
      count={godowns.length}
      loading={loading && godowns.length === 0}
      empty={<EmptyState title="No godowns yet">Add godowns in Inventory Setup.</EmptyState>}
    >
      {godowns.map((g) => (
        <RailItem key={g._id} active={selectedGodownId === g._id} onClick={() => setSelectedGodownId(g._id)}>
          <strong>{g.name}</strong>
          <div className="page-subtitle">Monitoring {countsByGodown.total[g._id] || 0} items</div>
        </RailItem>
      ))}
    </RailList>
  );

  let body;
  if (loading && stocks.length === 0) {
    body = <LoadingState label="Loading stock…" />;
  } else if (loadError && stocks.length === 0) {
    body = <ErrorState message={loadError} onRetry={loadData} />;
  } else if (activeStocks.length === 0) {
    body = (
      <EmptyState title={searchQuery.trim() ? "No items match your search" : "No stock items in this view"}>
        {viewMode === "low-stock" ? "Everything is above its threshold." : "Stock appears here once it is distributed to this godown."}
      </EmptyState>
    );
  } else {
    body = (
      <>
        <DataTable className="table--compact">
          <thead>
            <tr>
              <th scope="col">Stock item</th>
              <th scope="col">Stock group</th>
              <th scope="col">Current qty</th>
              <th scope="col">Threshold</th>
              <th scope="col">Set threshold</th>
              <th scope="col">Remove</th>
            </tr>
          </thead>
          <tbody>
            {visibleStocks.map((it) => {
              const rowId = it._id;
              const low = isLow(it);
              const unit = it.stockItemId?.unitId?.symbol || "";
              const busy = busyRow === rowId;
              const draft = thresholds[rowId] ?? "";
              const itemName = it.stockItemId?.name || "Unknown item";
              return (
                <tr key={rowId}>
                  <td>
                    <strong>{itemName}</strong>
                    {viewMode === "low-stock" && <div className="page-subtitle">{it.godownId?.name}</div>}
                  </td>
                  <td><Badge variant="info">{it.stockItemId?.stockGroupId?.name || "General"}</Badge></td>
                  <td>
                    <Badge variant={low ? "alert" : "success"}>{stockQuantityLabel(it.qtyBaseUnit, it.stockItemId, unit)}</Badge>
                  </td>
                  <td>{fmtQty(it.thresholdBaseUnit)} {unit}</td>
                  <td>
                    <form onSubmit={(event) => saveThreshold(event, it)} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <input
                        type="number" min="0" step="any" inputMode="decimal"
                        aria-label={`New threshold for ${itemName}`}
                        placeholder="Set"
                        value={draft}
                        disabled={busy}
                        onChange={(e) => setThresholds((prev) => ({ ...prev, [rowId]: e.target.value }))}
                        style={{ width: 72 }}
                      />
                      <Button
                        type="submit" size="sm" variant={draft !== "" ? "dark" : "ghost"}
                        disabled={busy || draft === ""}
                        aria-label={`Save threshold for ${itemName}`} title="Save threshold"
                      >
                        <Check size={16} /> Save
                      </Button>
                    </form>
                  </td>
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
              );
            })}
          </tbody>
        </DataTable>
        {!showAll && activeStocks.length > ROW_LIMIT && (
          <div style={{ display: "flex", justifyContent: "center", paddingTop: 12 }}>
            <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>Show all {activeStocks.length} items</Button>
          </div>
        )}
        {viewMode === "all" && activeBatches.length > 0 && (
          <div style={{ marginTop: 28 }}>
            <h3 style={{ marginBottom: 10 }}>Active stock batches</h3>
            <DataTable className="table--compact">
              <thead><tr><th>Product</th><th>Received</th><th>Expiry</th><th>Lot</th><th>Condition</th><th>Remaining</th><th>Price / unit</th></tr></thead>
              <tbody>{activeBatches.map((batch) => <tr key={batch._id}>
                <td><strong>{batch.stockItemId?.name || "Unknown product"}</strong></td>
                <td>{new Date(batch.receivedAt).toLocaleDateString("en-GB")}</td>
                <td>{batch.expiryDate ? new Date(batch.expiryDate).toLocaleDateString("en-GB") : "—"}</td>
                <td>{batch.lotNumber || "—"}</td>
                <td><Badge>{String(batch.condition || "unchecked").replace("_", " ")}</Badge></td>
                <td>{fmtQty(batch.remainingQtyBaseUnit)} {batch.stockItemId?.unitId?.symbol || ""}</td>
                <td>{batch.unitPrice == null ? "Unpriced" : `₹${Number(batch.unitPrice).toLocaleString("en-IN")}`}</td>
              </tr>)}</tbody>
            </DataTable>
          </div>
        )}
      </>
    );
  }

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <PageHeader
        title="Stock Levels"
        subtitle="Monitor quantities and low-stock thresholds by godown."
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
            <TableExport name="Stock levels" columns={exportColumns} rows={activeStocks} disabled={loading}
              filters={[
                { label: "View", value: viewMode === "low-stock" ? "Low stock" : "" },
                { label: "Godown", value: currentGodown?.name || "" },
                { label: "Search", value: searchQuery.trim() }
              ]} />
          </>
        }
      >
        <Tabs
          label="Stock view"
          value={viewMode}
          onChange={switchMode}
          items={[
            { value: "all", label: "All godowns" },
            { value: "low-stock", label: "Low stock", count: lowStocks.length },
            { value: "expiring", label: "Expiring", count: expiringCount }
          ]}
        />
        <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
          <Search size={14} aria-hidden="true" style={{ position: "absolute", left: 10, color: "var(--muted-soft)" }} />
          <input
            type="search" aria-label="Search item or group" placeholder="Search item or group..."
            value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
            style={{ paddingLeft: 30, width: 220 }}
          />
        </div>
      </PageHeader>

      {viewMode === "expiring" ? <ExpiringPanel batches={batches} loading={loading} /> : <SplitView rail={rail}>
        <DetailPanel
          head={
            <>
              <Meta label={viewMode === "low-stock" ? "Alerts" : "Current monitoring"}>{detailTitle}</Meta>
              <Meta label="Items" align="end">{fmtQty(activeStocks.length)}</Meta>
            </>
          }
        >
          <div style={{ paddingTop: 16 }}>
            {loadError && stocks.length > 0 && (
              <Banner variant="warn" style={{ marginBottom: 12 }}>
                Could not refresh: {loadError} <Button variant="ghost" size="sm" onClick={loadData}>Retry</Button>
              </Banner>
            )}
            {body}
          </div>
        </DetailPanel>
      </SplitView>}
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
