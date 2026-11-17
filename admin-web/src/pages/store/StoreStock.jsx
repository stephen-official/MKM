import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { useKitchenColumn, useKitchenRefetch } from "../../kitchenScope.js";
import { Badge, Card, DataTable, EmptyState, ErrorState, LoadingState, Tabs } from "../../components/ui/index.jsx";
import TableExport from "../../components/TableExport.jsx";
import { ListToolbar } from "../../components/ListToolbar.jsx";
import { useListFilters } from "../../components/useListFilters.js";
import { applyMulti, buildChips, facetOptions } from "../../components/listFilters.js";
import { stockQuantityLabel } from "../procurementPackaging.js";
import { daysLeftLabel } from "../godowns/expiring.js";
import { chipCounts, expiryKey, soonestExpiry, stockHealth, visibleRows } from "./storeStock.js";

const ROW_LIMIT = 100;
// What each ticked filter reads from a stock row.
const STOCK_FACETS = { group: (row) => row.stockItemId?.stockGroupId?.name || "General", kitchen: (row) => row.godownId?.name || "" };
const HEALTH = { out: { label: "Out", variant: "alert" }, low: { label: "Low", variant: "warn" }, ok: { label: "In stock", variant: "success" } };
const FILTER_LABELS = { all: "", low: "Low", out: "Out", expiring: "Use first" };

/* Store › Stock. What the chosen kitchen (or the central store) holds, in the kitchen app's plain words.
   Both reads come back narrowed by the server for the kitchen picked in the side menu; under "All kitchens" every
   kitchen is listed and a Kitchen column tells them apart. Read-only: nothing here changes stock. */
export const StoreStock = () => {
  const { showToast } = useToast();
  const showKitchen = useKitchenColumn();
  const [rows, setRows] = useState([]);
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const filters = useListFilters({ multi: ["group", "kitchen"] });
  const query = filters.query;
  const [filter, setFilter] = useState("all");
  const [showAll, setShowAll] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    setLoadError("");
    try {
      const [stockRes, batchRes] = await Promise.all([api.get("/godown-stocks"), api.get("/procurement/stock-batches")]);
      if (mine !== latest.current) return;
      setRows(Array.isArray(stockRes.data) ? stockRes.data : []);
      setBatches(Array.isArray(batchRes.data) ? batchRes.data : []);
    } catch (error) {
      if (mine !== latest.current) return;
      const message = error?.response?.data?.message || "Could not load stock.";
      setLoadError(message);
      showToast(message, "error");
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);
  useKitchenRefetch(load);

  const expiry = useMemo(() => soonestExpiry(batches), [batches]);
  // The ticked groups and kitchens narrow the rows first; the chips' numbers, the table and the export all follow them.
  const scoped = useMemo(() => applyMulti(rows, { group: filters.multi.group, kitchen: showKitchen ? filters.multi.kitchen : [] }, STOCK_FACETS), [rows, filters.multi, showKitchen]);
  const counts = useMemo(() => chipCounts(scoped, expiry), [scoped, expiry]);
  const list = useMemo(() => visibleRows(scoped, { query, filter, expiry }), [scoped, query, filter, expiry]);
  const groups = useMemo(() => [
    { key: "group", legend: "Category", chip: "", options: facetOptions(rows, STOCK_FACETS.group) },
    ...(showKitchen ? [{ key: "kitchen", legend: "Kitchen", chip: "", options: facetOptions(rows, STOCK_FACETS.kitchen) }] : []),
  ], [rows, showKitchen]);
  const chips = buildChips({ groups, multi: { group: filters.multi.group, kitchen: showKitchen ? filters.multi.kitchen : [] } });
  const shown = showAll ? list : list.slice(0, ROW_LIMIT);
  const lead = rows.length && !showKitchen ? rows[0].godownId?.name : "";
  // The Export file: every row the search and chip leave (not only the first 100 on screen), in the table's own columns.
  const exportColumns = [
    { label: "Item", value: (row) => row.stockItemId?.name || "Unknown item" },
    ...(showKitchen ? [{ label: "Kitchen", value: (row) => row.godownId?.name || "" }] : []),
    { label: "Category", value: (row) => row.stockItemId?.stockGroupId?.name || "General" },
    { label: "In stock", value: (row) => stockQuantityLabel(row.qtyBaseUnit, row.stockItemId, row.stockItemId?.unitId?.symbol || "") },
    { label: "Status", value: (row) => HEALTH[stockHealth(row)].label },
    { label: "Use first", value: (row) => { const days = expiry.get(expiryKey(row)); return days === undefined ? "" : daysLeftLabel(days); } }
  ];

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15 }}>Stock{lead ? ` · ${lead}` : ""}</h3>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>
            {showKitchen ? "Every kitchen together. Pick one in the side menu to see just that kitchen." : "Following the kitchen chosen in the side menu."}
          </p>
        </div>
      </div>
      <Tabs label="Stock filter" value={filter} onChange={(next) => { setFilter(next); setShowAll(false); }} items={[
        { value: "all", label: "All", count: counts.all },
        { value: "low", label: "Low", count: counts.low },
        { value: "out", label: "Out", count: counts.out },
        { value: "expiring", label: "Use first", count: counts.expiring }
      ]} />
      <div style={{ paddingTop: 12 }}>
        <ListToolbar
          search={{ value: filters.query, onChange: (value) => { filters.setQuery(value); setShowAll(false); }, label: "Search items", placeholder: "Search items" }}
          groups={groups} multi={filters.multi} onToggle={filters.toggle}
          chips={chips} onRemoveChip={filters.removeChip} activeCount={chips.length} filtered={filters.filtered} onClearAll={filters.clearAll}
          shown={list.length} total={counts[filter]} loading={loading && !rows.length}>
          <TableExport name="Stock" columns={exportColumns} rows={list} disabled={loading && !rows.length}
            filters={[{ label: "Kitchen", value: lead }, ...chips.map((chip) => ({ label: "Filter", value: chip.label })), { label: "Search", value: query.trim() }, { label: "Show", value: FILTER_LABELS[filter] }]} />
        </ListToolbar>
      </div>
      <div style={{ paddingTop: 4 }}>
        {loadError && !rows.length ? <ErrorState message={loadError} onRetry={load} />
          : loading && !rows.length ? <LoadingState label="Loading stock…" />
          : list.length === 0 ? <EmptyState title="Nothing to show">{rows.length ? "No item matches this search or filter." : "No stock is recorded here yet."}</EmptyState>
          : (
            <>
              <DataTable cards className="table--compact">
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    {showKitchen && <th scope="col">Kitchen</th>}
                    <th scope="col">Category</th>
                    <th scope="col">In stock</th>
                    <th scope="col">Status</th>
                    <th scope="col">Use first</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => {
                    const health = HEALTH[stockHealth(row)];
                    const days = expiry.get(expiryKey(row));
                    return (
                      <tr key={row._id}>
                        <td><strong>{row.stockItemId?.name || "Unknown item"}</strong></td>
                        {showKitchen && <td>{row.godownId?.name || ""}</td>}
                        <td>{row.stockItemId?.stockGroupId?.name || "General"}</td>
                        <td>{stockQuantityLabel(row.qtyBaseUnit, row.stockItemId, row.stockItemId?.unitId?.symbol || "")}</td>
                        <td><Badge variant={health.variant}>{health.label}</Badge></td>
                        <td>{days === undefined ? "—" : <Badge variant={days < 0 ? "alert" : days <= 7 ? "warn" : "neutral"}>{daysLeftLabel(days)}</Badge>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
              {!showAll && list.length > ROW_LIMIT && (
                <div style={{ display: "flex", justifyContent: "center", paddingTop: 12 }}>
                  <button type="button" className="kg-chip" onClick={() => setShowAll(true)}>Show all {list.length} items</button>
                </div>
              )}
            </>
          )}
      </div>
    </Card>
  );
};
