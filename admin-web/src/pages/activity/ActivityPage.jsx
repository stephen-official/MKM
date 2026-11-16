import { useEffect, useMemo, useState } from "react";
import { Clock } from "lucide-react";
import { api } from "../../api.js";
import { useKitchenRefetch } from "../../kitchenScope.js";
import { Banner, Button, Card, DataTable, DateField, EmptyState, ErrorState, LoadingState, PageHeader, Tabs, Badge } from "../../components/ui/index.jsx";
import { ListToolbar } from "../../components/ListToolbar.jsx";
import TableExport from "../../components/TableExport.jsx";
import { useListFilters } from "../../components/useListFilters.js";
import { applyMulti, buildChips, facetOptions } from "../../components/listFilters.js";
import { PERIODS, periodRange, rangeLabel, rangeProblem } from "../transactions/transactions.js";
import { errMsg } from "../shared/format.js";
import "../exports/exports.css";
import { EXPORT_COLUMNS, areaLabel, matchesSearch, whenText, whoText } from "./activityLog.js";

const PAGE = 100;
const FACETS = { area: (row) => row.area, who: (row) => row.who?.name || "System", kitchen: (row) => row.kitchen?.name || "" };

/* Activity log (super admin): what changed, who did it, and when, in plain sentences, for a period. It gathers the log the app
   writes when stock, usage, products, kitchens, suppliers or settings change with the records that already tell their own story
   (user changes, feature switches, order histories, issues, adjustments, transfers). Read-only; follows the kitchen picker. */
export function ActivityPage() {
  const [period, setPeriod] = useState("week");
  const [custom, setCustom] = useState(() => periodRange("week"));
  const [rows, setRows] = useState([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloads, setReloads] = useState(0);
  const [pageState, setPageState] = useState({ key: "", limit: PAGE });
  const filters = useListFilters({ multi: ["area", "who", "kitchen"] });

  const problem = period === "custom" ? rangeProblem(custom) : null;
  const applied = useMemo(() => (period === "custom" ? custom : periodRange(period)), [period, custom]);

  useEffect(() => {
    if (problem) return undefined;
    let ignore = false;
    api.get("/activity", { params: applied })
      .then(({ data }) => { if (!ignore) { setRows(data?.data || []); setTruncated(Boolean(data?.meta?.truncated)); setError(""); } })
      .catch((err) => { if (!ignore) { setRows([]); setError(errMsg(err, "Could not load the activity log. Check the period and try again.")); } })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [applied, problem, reloads]);
  useKitchenRefetch(() => { setLoading(true); setReloads((n) => n + 1); });

  // The search narrows first; the ticked areas, people and kitchens narrow further. The panel's options come from what is left.
  const base = useMemo(() => rows.filter((row) => matchesSearch(row, filters.query)), [rows, filters.query]);
  const list = useMemo(() => applyMulti(base, filters.multi, FACETS), [base, filters.multi]);
  const groups = useMemo(() => [
    { key: "area", legend: "Area", chip: "", options: facetOptions(base, FACETS.area, areaLabel) },
    { key: "who", legend: "Done by", chip: "By", options: facetOptions(base, FACETS.who) },
    { key: "kitchen", legend: "Kitchen", chip: "", options: facetOptions(base, FACETS.kitchen) },
  ], [base]);
  const chips = buildChips({ groups, multi: filters.multi });
  const filterKey = JSON.stringify([applied, filters.query, filters.multi]);
  const limit = pageState.key === filterKey ? pageState.limit : PAGE;
  const label = rangeLabel(applied);

  return (
    <div className="exp-page">
      <PageHeader title="Activity log" subtitle="What changed, who did it and when. Nothing here can be edited or removed." />
      <Card>
        <Tabs label="Period" value={period} onChange={setPeriod} items={PERIODS.map((p) => ({ value: p.value, label: p.label }))} />
        {period === "custom" ? (
          <div className="exp-custom" style={{ margin: "10px 0" }}>
            <DateField aria-label="From date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
            <span aria-hidden="true">to</span>
            <DateField aria-label="Through date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
          </div>
        ) : <p className="exp-resolved" style={{ margin: "10px 0" }}><Clock size={14} aria-hidden="true" /> {label}</p>}
        {problem && <Banner variant="warn">{problem}</Banner>}
        {truncated && <Banner variant="warn">This period has too many entries to show at once. Choose a shorter period to see them all.</Banner>}

        <ListToolbar
          search={{ value: filters.query, onChange: filters.setQuery, label: "Search the activity log", placeholder: "Search what happened, who or where…" }}
          groups={groups} multi={filters.multi} onToggle={filters.toggle}
          chips={chips} onRemoveChip={filters.removeChip} activeCount={filters.activeCount} filtered={filters.filtered} onClearAll={filters.clearAll}
          shown={list.length} total={rows.length} loading={loading && !rows.length}>
          <TableExport name="Activity log" columns={EXPORT_COLUMNS} rows={list} disabled={loading || list.length === 0}
            filters={[{ label: "Period", value: label }, ...chips.map((chip) => ({ label: "Filter", value: chip.label })), { label: "Search", value: filters.query.trim() }]} />
        </ListToolbar>

        {error && !rows.length ? <ErrorState message={error} onRetry={() => { setLoading(true); setReloads((n) => n + 1); }} />
          : loading && !rows.length ? <LoadingState label="Loading the activity log…" />
          : list.length === 0 ? <EmptyState title={filters.filtered ? "Nothing matches" : "No activity in this period"}>{filters.filtered ? "Try a different search or fewer filters." : "Changes appear here as they happen. Try a longer period."}</EmptyState>
          : (
            <>
              <DataTable cards className="table--compact">
                <thead><tr><th scope="col">When</th><th scope="col">Done by</th><th scope="col">What happened</th><th scope="col">Area</th><th scope="col">Kitchen</th></tr></thead>
                <tbody>
                  {list.slice(0, limit).map((row) => (
                    <tr key={row.id}>
                      <td>{whenText(row)}</td>
                      <td>{whoText(row)}</td>
                      <td><strong style={{ fontWeight: 500 }}>{row.summary}</strong></td>
                      <td><Badge>{areaLabel(row.area)}</Badge></td>
                      <td>{row.kitchen?.name || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              {list.length > limit && (
                <div style={{ display: "flex", justifyContent: "center", paddingTop: 12 }}>
                  <Button variant="ghost" size="sm" onClick={() => setPageState({ key: filterKey, limit: limit + PAGE })}>Show more ({list.length - limit} left)</Button>
                </div>
              )}
            </>
          )}
      </Card>
    </div>
  );
}
