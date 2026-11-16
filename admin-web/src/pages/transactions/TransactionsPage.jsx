import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, Filter, Search, X } from "lucide-react";
import { api } from "../../api.js";
import { Banner, Button, DateField, EmptyState, ErrorState, LoadingState, PageHeader, Tabs } from "../../components/ui/index.jsx";
import { useKitchenRefetch } from "../../kitchenScope.js";
import TableExport from "../../components/TableExport.jsx";
import { errMsg, formatQty } from "../shared/format.js";
import {
  EXPORT_HEADER, KIND_LABELS, PERIODS, SOURCE_LABELS, TABS, activeFilterCount, emptyFilters, exportRows, filterOptions,
  filterRows, inTab, nextSort, periodRange, rangeLabel, rangeProblem, sortRows, totalsOf,
} from "./transactions.js";
import "./transactions.css";

/* Every usage record, purchase and transfer in a period, one row per record (HungerHunt admin Transactions).
   The period is the only thing that goes back to the server; tabs, search, filters and sorting work on what
   came back. Each tab keeps its own filters. */

const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const IST = { timeZone: "Asia/Kolkata" };
const dateOf = (iso) => new Intl.DateTimeFormat("en-IN", { ...IST, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
const timeOf = (iso) => new Intl.DateTimeFormat("en-IN", { ...IST, hour: "numeric", minute: "2-digit" }).format(new Date(iso));

const STATUS_PILL = {
  recorded: "routine", pending: "soon", open: "soon", closed: "soon", waiting_to_distribute: "soon",
  approved: "low", ordered: "low", on_the_way: "low",
  accepted: "ok", delivered: "ok", distributed: "ok",
  rejected: "expired", cancelled: "expired",
};

const COLUMNS = [
  { key: "at", label: "When" },
  { key: "kind", label: "Type" },
  { key: "kitchen", label: "Kitchen" },
  { key: "items", label: "Items", align: "right" },
  { key: "status", label: "Status" },
  { key: "value", label: "Value", align: "right" },
  { key: "reference", label: "Reference" },
  { key: "by", label: "By" },
];

const kitchenText = (row) => (row.kind === "transfer" && row.from && row.to ? `${row.from.name} → ${row.to.name}` : row.kitchens.map((k) => k.name).join(", ") || "—");

const valueNote = (row) => {
  if (row.value == null) return row.kind === "purchase" ? "Nothing received yet" : row.kind === "transfer" ? "Not moved yet" : "No price recorded";
  if (row.valueComplete) return "";
  return row.kind === "purchase" ? "Received so far" : "Some items had no price";
};

const linkedView = (params) => {
  const tab = TABS.some((t) => t.value === params.get("tab")) ? params.get("tab") : "all";
  const from = params.get("from");
  const to = params.get("to");
  if (from && to && !rangeProblem({ from, to })) return { tab, period: "custom", range: { from, to } };
  const period = PERIODS.some((p) => p.value === params.get("period")) && params.get("period") !== "custom" ? params.get("period") : "month";
  return { tab, period, range: periodRange(period) };
};

const FilterGroup = ({ legend, options, selected, onToggle, labelOf = (o) => o.value }) => (
  options.length > 0 && (
    <fieldset className="tx-filter__group">
      <legend>{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className="tx-filter__option">
          <input type="checkbox" checked={selected.includes(option.value)} onChange={() => onToggle(option.value)} />
          <span>{labelOf(option)}</span>
          <b>{option.count}</b>
        </label>
      ))}
    </fieldset>
  )
);

const RowDetails = ({ row }) => {
  const facts = [
    ["When", `${dateOf(row.at)}, ${timeOf(row.at)}`],
    ["Type", `${KIND_LABELS[row.kind]}${SOURCE_LABELS[row.source] ? ` · ${SOURCE_LABELS[row.source]}` : ""}`],
    ["Reference", row.reference],
    ["Kitchen", kitchenText(row)],
    ["Status", row.statusLabel],
    ["By", row.by],
    ["Accepted by", row.acceptedBy],
    ["Supplier", row.supplier],
    ["Invoice no.", row.invoiceNo],
    ["Value", row.value == null ? null : `${money(row.value)}${valueNote(row) ? ` (${valueNote(row).toLowerCase()})` : ""}`],
    ["Note", row.note],
  ].filter(([, value]) => value);
  const showKitchen = row.items.some((line) => line.kitchen);
  return (
    <div className="tx-detail">
      <table className="tx-detail__items">
        <thead>
          <tr>
            <th>Product</th>
            {showKitchen && <th>Kitchen</th>}
            <th className="tx-num">Quantity</th>
            <th className="tx-num">Value</th>
          </tr>
        </thead>
        <tbody>
          {row.items.map((line, index) => (
            <tr key={`${line.productId}-${index}`}>
              <td data-label="Product"><strong>{line.name}</strong>{line.group && <small>{line.group}</small>}</td>
              {showKitchen && <td data-label="Kitchen">{line.kitchen || "—"}</td>}
              <td data-label="Quantity" className="tx-num">{formatQty(line.qty)} {line.unit}{line.pack && <small>{line.pack}</small>}</td>
              <td data-label="Value" className="tx-num">{line.value == null ? "—" : money(line.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="tx-detail__facts">
        {facts.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </div>
  );
};

export function TransactionsPage() {
  const [params, setParams] = useSearchParams();
  const [linked] = useState(() => linkedView(params));
  const [tab, setTab] = useState(linked.tab);
  const [period, setPeriod] = useState(linked.period);
  const [custom, setCustom] = useState(linked.range);
  const [applied, setApplied] = useState(linked.range);
  const [rows, setRows] = useState([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloads, setReloads] = useState(0);
  const [query, setQuery] = useState("");
  const [filtersByTab, setFiltersByTab] = useState(() => Object.fromEntries(TABS.map((t) => [t.value, emptyFilters()])));
  const [panelOpen, setPanelOpen] = useState(false);
  const [openRows, setOpenRows] = useState(() => new Set());
  const [sort, setSort] = useState({ key: "at", direction: "desc" });
  const panelRef = useRef(null);
  const filters = filtersByTab[tab];
  const setFilters = (update) => setFiltersByTab((current) => ({ ...current, [tab]: typeof update === "function" ? update(current[tab]) : update }));

  // One request per applied period; an answer for a period no longer on screen is dropped.
  useEffect(() => {
    let ignore = false;
    api.get("/transactions", { params: applied })
      .then(({ data }) => {
        if (ignore) return;
        setRows(data?.data || []);
        setTruncated(Boolean(data?.meta?.truncated));
        setError("");
      })
      .catch((err) => {
        if (ignore) return;
        setRows([]);
        setError(errMsg(err, "Couldn't load transactions. Check the period and try again."));
      })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [applied, reloads]);

  // The server narrows every list to the kitchen chosen in the side menu, so choosing another reloads the period.
  useKitchenRefetch(() => { setLoading(true); setReloads((n) => n + 1); });

  // The tab and period live in the address, so a view can be shared or bookmarked.
  useEffect(() => {
    const next = { tab };
    if (period === "custom") Object.assign(next, applied); else next.period = period;
    setParams(next, { replace: true });
  }, [tab, period, applied, setParams]);

  useEffect(() => {
    if (!panelOpen) return undefined;
    const onPointer = (event) => { if (!panelRef.current?.contains(event.target)) setPanelOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") setPanelOpen(false); };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [panelOpen]);

  const show = (range) => {
    setLoading(true);
    setError("");
    setOpenRows(new Set());
    setApplied(range);
  };
  const choosePeriod = (key) => {
    setPeriod(key);
    if (key === "custom") return;
    const range = periodRange(key);
    setCustom(range);
    show(range);
  };
  const applyCustom = (event) => {
    event.preventDefault();
    const problem = rangeProblem(custom);
    if (problem) { setError(problem); return; }
    show({ ...custom });
  };

  const visible = useMemo(() => sortRows(filterRows(rows, { tab, query, filters }), sort), [rows, tab, query, filters, sort]);
  const options = useMemo(() => filterOptions(rows, tab), [rows, tab]);
  const totals = useMemo(() => totalsOf(visible), [visible]);
  const activeFilters = activeFilterCount(filters);
  const filtered = Boolean(query.trim()) || activeFilters > 0;

  const toggleIn = (field, value) => setFilters((current) => ({
    ...current, [field]: current[field].includes(value) ? current[field].filter((v) => v !== value) : [...current[field], value],
  }));
  const clearAll = () => { setQuery(""); setFilters(emptyFilters()); };
  const toggleRow = (id) => setOpenRows((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const statusLabels = new Map(options.statuses.map((o) => [o.value, o.label]));
  const chips = [
    ...filters.kitchens.map((v) => ({ key: `k-${v}`, label: v, clear: () => toggleIn("kitchens", v) })),
    ...filters.statuses.map((v) => ({ key: `s-${v}`, label: statusLabels.get(v) || v, clear: () => toggleIn("statuses", v) })),
    ...filters.people.map((v) => ({ key: `p-${v}`, label: `By ${v}`, clear: () => toggleIn("people", v) })),
    ...filters.sources.map((v) => ({ key: `o-${v}`, label: SOURCE_LABELS[v] || v, clear: () => toggleIn("sources", v) })),
    ...(filters.min !== "" || filters.max !== ""
      ? [{ key: "value", label: filters.min !== "" && filters.max !== "" ? `${money(filters.min)} – ${money(filters.max)}` : filters.min !== "" ? `At least ${money(filters.min)}` : `Up to ${money(filters.max)}`, clear: () => setFilters((c) => ({ ...c, min: "", max: "" })) }]
      : []),
  ];

  // The standard Export: one row per item line (a record with no lines gets one row), columns from transactions.js so the
  // old Excel and this one cannot differ. Quantity and the two values are numbers; the file also lists the period and filters.
  const exportData = useMemo(() => exportRows(visible, { dateOf, timeOf }), [visible]);
  const NUMBER_COLUMNS = { Quantity: "number", "Line value (₹)": "money", "Record value (₹)": "money" };
  const exportColumns = EXPORT_HEADER.map((label, index) => ({ label, value: (cells) => cells[index], type: NUMBER_COLUMNS[label] }));
  const exportFilters = [
    { label: "Tab", value: TABS.find((t) => t.value === tab)?.label },
    { label: "Period", value: rangeLabel(applied) },
    ...chips.map((chip) => ({ label: "Filter", value: chip.label })),
    { label: "Search", value: query.trim() },
  ];

  const tabCount = (value) => rows.filter((row) => inTab(row, value)).length;
  const multiDay = applied.from !== applied.to;

  return (
    <div className="tx-page">
      <PageHeader
        title="Transactions"
        subtitle={`Every usage record, purchase and transfer for ${rangeLabel(applied)}.`}
        actions={(
          <TableExport name="Transactions" columns={exportColumns} rows={exportData} filters={exportFilters} disabled={loading || Boolean(error) || exportData.length === 0} />
        )}
      />

      <div className="tx-period kg-glass">
        <div className="ks-filters" role="group" aria-label="Period">
          {PERIODS.map((option) => (
            <button key={option.value} type="button" className={`ks-filter${period === option.value ? " ks-filter--active" : ""}`} aria-pressed={period === option.value} onClick={() => choosePeriod(option.value)}>
              {option.label}
            </button>
          ))}
        </div>
        {period === "custom" && (
          <form className="tx-period__custom" onSubmit={applyCustom}>
            <DateField aria-label="From date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
            <span className="tx-muted">to</span>
            <DateField aria-label="To date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
            <Button type="submit" size="sm">Show</Button>
          </form>
        )}
      </div>

      <Tabs
        label="Transaction types"
        items={TABS.map((t) => ({ value: t.value, label: t.label, count: loading ? undefined : tabCount(t.value) }))}
        value={tab}
        onChange={(next) => { setTab(next); setPanelOpen(false); }}
      />

      <div className="tx-tiles">
        <div className="tx-tile kg-glass"><span className="kg-label">Records{filtered ? " (filtered)" : ""}</span><strong>{loading ? "…" : totals.records}</strong></div>
        <div className="tx-tile kg-glass">
          <span className="kg-label">Value recorded</span>
          <strong>{loading ? "…" : money(totals.value)}</strong>
          {!loading && totals.unvalued > 0 && <small>{totals.unvalued} without a value</small>}
        </div>
        <div className="tx-tile kg-glass"><span className="kg-label">Products</span><strong>{loading ? "…" : totals.products}</strong></div>
        <div className="tx-tile kg-glass"><span className="kg-label">Kitchens</span><strong>{loading ? "…" : totals.kitchens}</strong></div>
      </div>

      <div className="tx-toolbar">
        <label className="ks-search tx-search">
          <Search size={18} aria-hidden="true" />
          <input type="search" aria-label="Search transactions" placeholder="Search reference, kitchen, product, person or supplier…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" aria-label="Clear search" onClick={() => setQuery("")}><X size={16} /></button>}
        </label>
        <div className="tx-filter" ref={panelRef}>
          <button type="button" className={`ks-filter${activeFilters ? " ks-filter--active" : ""}`} aria-expanded={panelOpen} aria-controls="tx-filter-panel" onClick={() => setPanelOpen((open) => !open)}>
            <Filter size={14} aria-hidden="true" /> Filters {activeFilters > 0 && <span>{activeFilters}</span>}
          </button>
          {panelOpen && (
            <div className="tx-filter__panel kg-glass" id="tx-filter-panel" role="dialog" aria-label={`Filters for ${TABS.find((t) => t.value === tab)?.label}`}>
              <div className="tx-filter__head"><strong>Filters</strong><small>{TABS.find((t) => t.value === tab)?.label}</small></div>
              <FilterGroup legend="Kitchen" options={options.kitchens} selected={filters.kitchens} onToggle={(v) => toggleIn("kitchens", v)} />
              <FilterGroup legend="Status" options={options.statuses} selected={filters.statuses} onToggle={(v) => toggleIn("statuses", v)} labelOf={(o) => o.label} />
              <FilterGroup legend="Source" options={options.sources} selected={filters.sources} onToggle={(v) => toggleIn("sources", v)} labelOf={(o) => o.label} />
              <FilterGroup legend="By" options={options.people} selected={filters.people} onToggle={(v) => toggleIn("people", v)} />
              <fieldset className="tx-filter__group">
                <legend>Value</legend>
                <div className="tx-filter__range">
                  <label><span>Min ₹</span><input inputMode="decimal" value={filters.min} onChange={(e) => setFilters({ ...filters, min: e.target.value.replace(/[^\d.]/g, "") })} /></label>
                  <label><span>Max ₹</span><input inputMode="decimal" value={filters.max} onChange={(e) => setFilters({ ...filters, max: e.target.value.replace(/[^\d.]/g, "") })} /></label>
                </div>
              </fieldset>
              <div className="tx-filter__actions">
                <Button variant="ghost" size="sm" disabled={!activeFilters} onClick={() => setFilters(emptyFilters())}>Reset</Button>
                <Button size="sm" onClick={() => setPanelOpen(false)}>Done</Button>
              </div>
            </div>
          )}
        </div>
        {filtered && <Button variant="ghost" size="sm" onClick={clearAll}>Clear all</Button>}
        <span className="tx-count">{loading ? "Loading…" : `${visible.length} of ${tabCount(tab)} shown`}</span>
      </div>

      {chips.length > 0 && (
        <div className="tx-chips" aria-label="Applied filters">
          {chips.map((chip) => (
            <button key={chip.key} type="button" className="kg-pill kg-pill--low tx-chip" onClick={chip.clear} aria-label={`Remove filter ${chip.label}`}>
              {chip.label} <X size={12} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {truncated && <Banner variant="warn">This period has too many records to show at once. Choose a shorter period to see them all.</Banner>}

      {loading ? (
        <LoadingState label="Loading transactions…" />
      ) : error ? (
        <ErrorState message={error} onRetry={() => { setLoading(true); setReloads((n) => n + 1); }} />
      ) : visible.length === 0 ? (
        <EmptyState
          title={tabCount(tab) === 0 ? "No transactions in this period" : "Nothing matches these filters"}
          action={filtered ? <Button variant="ghost" onClick={clearAll}>Clear filters</Button> : undefined}
        >
          {tabCount(tab) === 0 ? "Usage records, purchases and transfers will appear here as they happen. Try a longer period." : "Try a different search or fewer filters."}
        </EmptyState>
      ) : (
        <div className="tx-table-wrap kg-glass">
          <table className="tx-table">
            <thead>
              <tr>
                {COLUMNS.map(({ key, label, align }) => {
                  const active = sort.key === key;
                  return (
                    <th key={key} aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : undefined} className={align === "right" ? "tx-num" : undefined}>
                      <button type="button" className={`tx-sort${active ? " tx-sort--active" : ""}`} onClick={() => setSort((current) => nextSort(current, key))}>
                        {label}
                        {active && <ChevronDown size={14} aria-hidden="true" className={sort.direction === "asc" ? "tx-caret--up" : ""} />}
                      </button>
                    </th>
                  );
                })}
                <th aria-label="Details" />
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const open = openRows.has(row.id);
                const note = valueNote(row);
                return (
                  <Fragment key={row.id}>
                    <tr className={`tx-row${open ? " tx-row--open" : ""}`} aria-expanded={open} tabIndex={0} onClick={() => toggleRow(row.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleRow(row.id); } }}>
                      <td data-label="When">{multiDay && <span className="tx-date">{dateOf(row.at)}</span>}<span className="tx-time">{timeOf(row.at)}</span></td>
                      <td data-label="Type">
                        <strong>{KIND_LABELS[row.kind]}</strong>
                        {row.source === "old_buying_list" && <small>Old buying list</small>}
                      </td>
                      <td data-label="Kitchen">{kitchenText(row)}</td>
                      <td data-label="Items" className="tx-num">{row.itemCount}</td>
                      <td data-label="Status"><span className={`kg-pill kg-pill--${STATUS_PILL[row.status] || "routine"}`}>{row.statusLabel}</span></td>
                      <td data-label="Value" className="tx-num">
                        {row.value == null ? <span className="tx-muted">—</span> : <strong>{money(row.value)}</strong>}
                        {note && <small>{note}</small>}
                      </td>
                      <td data-label="Reference" className="tx-mono">{row.reference}</td>
                      <td data-label="By">{row.by || <span className="tx-muted">—</span>}</td>
                      <td className="tx-chevron-cell"><ChevronDown size={18} aria-hidden="true" className={`tx-chevron${open ? " tx-chevron--open" : ""}`} /></td>
                    </tr>
                    {open && (
                      <tr className="tx-detail-row">
                        <td colSpan={COLUMNS.length + 1}><RowDetails row={row} /></td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
