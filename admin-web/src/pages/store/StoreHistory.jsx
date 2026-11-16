import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { actAs, useKitchenColumn, useKitchenRefetch } from "../../kitchenScope.js";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import { jobKitchen } from "../../kitchenPrompt.js";
import { useFeatureFlags } from "../../features/FeatureFlagsContext.js";
import { formatDateTime } from "../../businessTime.js";
import { Badge, Card, DateField, EmptyState, ErrorState, LoadingState, Tabs } from "../../components/ui/index.jsx";
import TableExport from "../../components/TableExport.jsx";
import { ListToolbar } from "../../components/ListToolbar.jsx";
import { useListFilters } from "../../components/useListFilters.js";
import { applyMulti, buildChips, facetOptions } from "../../components/listFilters.js";
import { filterEntries, isWaiting, transferEntries, usageEntries } from "./storeHistory.js";
import { UsageDialog } from "./UsageDialog.jsx";
import "../planning/planning.css";

const PAGE = 50;
const STATUS_VARIANT = { accepted: "success", rejected: "alert", pending: "warn" };
const SOURCES = { usage: { path: "/consumptions", build: usageEntries }, transfers: { path: "/transfers", build: transferEntries } };
// One row per item line, newest first. Usage and transfers each have their own columns, as on the cards.
// What each ticked filter reads from an entry.
const FACETS = { kitchen: (e) => e.kitchen, by: (e) => e.by, status: (e) => e.status, sender: (e) => e.from };
const flatten = (entries) => entries.flatMap((entry) => entry.items.map((item) => ({ entry, item })));
const USAGE_COLUMNS = [
  { label: "Recorded", value: ({ entry }) => formatDateTime(entry.when) },
  { label: "Kitchen", value: ({ entry }) => entry.kitchen },
  { label: "For date", value: ({ entry }) => entry.forDate },
  { label: "Item", value: ({ item }) => item.name },
  { label: "Used", value: ({ item }) => item.qty },
  { label: "Recorded by", value: ({ entry }) => entry.by }
];
const TRANSFER_COLUMNS = [
  { label: "Sent", value: ({ entry }) => formatDateTime(entry.when) },
  { label: "From", value: ({ entry }) => entry.from },
  { label: "To", value: ({ entry }) => entry.to },
  { label: "Item", value: ({ item }) => item.name },
  { label: "Quantity", value: ({ item }) => item.qty },
  { label: "Status", value: ({ entry }) => entry.status }
];
const EMPTY = {
  usage: "No usage has been recorded here yet.",
  transfers: "No transfers have been sent or received here yet."
};

/* Store › History. What was used and what moved between kitchens, newest first, for the kitchen chosen in the side
   menu. Both lists come back narrowed by the server (a transfer shows for either side). Read-only. */
export const StoreHistory = () => {
  const { showToast } = useToast();
  const showKitchen = useKitchenColumn();
  const [view, setView] = useState("usage");
  const [data, setData] = useState({ usage: [], transfers: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const filters = useListFilters({ multi: ["kitchen", "by", "status", "sender"], scalar: ["date"] });
  const { query } = filters;
  const date = filters.scalar.date;
  const [pageState, setPageState] = useState({ key: "", limit: PAGE });
  const [recording, setRecording] = useState(null); // { _id, name }: the kitchen a usage job is being done for
  const { isSuperAdmin } = useFeatureFlags();
  const { confirm, dialog } = useConfirm();
  const answering = useRef(new Map()); // one retry-safe key per transfer being accepted (see respond)
  const [answeringId, setAnsweringId] = useState("");
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    setLoadError("");
    try {
      const [usage, transfers] = await Promise.all([api.get(SOURCES.usage.path), api.get(SOURCES.transfers.path)]);
      if (mine !== latest.current) return;
      setData({ usage: SOURCES.usage.build(usage.data || []), transfers: SOURCES.transfers.build(transfers.data || []) });
    } catch (error) {
      if (mine !== latest.current) return;
      const message = error?.response?.data?.message || error?.response?.data?.error || "Could not load history.";
      setLoadError(message);
      showToast(message, "error");
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);
  useKitchenRefetch(load);

  // The kitchen chosen in the side menu, else ask "Which kitchen is this for?" (backing out does nothing).
  const startUsage = async () => {
    const kitchen = await jobKitchen();
    if (kitchen) setRecording(kitchen);
  };

  /* Accept or reject a transfer for the kitchen it was sent to, as that kitchen's own job (X-Act-As-Kitchen). Accepting
     moves stock in one transaction, so it carries a key: a repeated request answers with the first result, never moves
     stock twice. The key is kept per transfer and replaced only after a refusal (4xx), since anything else may have landed
     (the same pattern as HungerHunt's Receive). */
  const respond = async (entry, action) => {
    if (answeringId) return;
    const lines = entry.items.map((item) => `${item.name} ${item.qty}`).join(", ");
    const ok = await confirm(action === "accept"
      ? { title: `Accept for ${entry.to}?`, message: `${lines} moves from ${entry.from} into ${entry.to}'s stock now. This cannot be undone.`, confirmLabel: "Accept" }
      : { title: `Reject for ${entry.to}?`, message: `Nothing moves. ${entry.from} keeps the stock.`, confirmLabel: "Reject" });
    if (!ok) return;
    const keyId = `${entry.id}:${action}`;
    if (!answering.current.has(keyId)) answering.current.set(keyId, crypto.randomUUID());
    setAnsweringId(entry.id);
    try {
      const config = actAs(entry.toId);
      await api.post(`/user-transfers/${entry.id}/${action}`, {}, { headers: { ...config.headers, "Idempotency-Key": answering.current.get(keyId) } });
      answering.current.delete(keyId);
      showToast(action === "accept" ? `Accepted for ${entry.to}` : `Rejected for ${entry.to}`, "success");
      load();
    } catch (error) {
      showToast(error?.response?.data?.message || error?.response?.data?.error || "Could not save. Check the connection and try again.", "error");
      if (error?.response?.status >= 400 && error.response.status < 500) answering.current.delete(keyId);
      load();
    } finally {
      setAnsweringId("");
    }
  };

  // The search and date narrow first; the ticked kitchens, people and statuses narrow further. The panel's options come from what is left.
  const base = useMemo(() => filterEntries(data[view], { query, date }), [data, view, query, date]);
  const groups = useMemo(() => (view === "usage"
    ? [...(showKitchen ? [{ key: "kitchen", legend: "Kitchen", chip: "", options: facetOptions(base, FACETS.kitchen) }] : []), { key: "by", legend: "Recorded by", chip: "By", options: facetOptions(base, FACETS.by) }]
    : [{ key: "status", legend: "Status", chip: "", options: facetOptions(base, FACETS.status, (v) => v) }, { key: "sender", legend: "Sent from", chip: "From", options: facetOptions(base, FACETS.sender) }]),
  [view, base, showKitchen]);
  const list = useMemo(() => applyMulti(base, filters.multi, FACETS), [base, filters.multi]);
  const chips = buildChips({ groups, multi: filters.multi, scalar: filters.scalar, scalarLabels: { date: (value) => `On ${value}` } });
  // How many cards show: back to the first page whenever the view or any filter changes (the count belongs to one filter set).
  const filterKey = JSON.stringify([view, filters.query, filters.multi, filters.scalar]);
  const limit = pageState.key === filterKey ? pageState.limit : PAGE;
  const shown = list.slice(0, limit);
  const changeView = (next) => { setView(next); filters.resetMulti(); };

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15 }}>History</h3>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>Usage and transfers, newest first, for the kitchen chosen in the side menu.</p>
        </div>
        {isSuperAdmin && <button type="button" className="kg-chip" onClick={startUsage}>Record usage</button>}
      </div>
      <ListToolbar
        search={{ value: filters.query, onChange: filters.setQuery, label: "Search items or kitchens", placeholder: "Search items or kitchens" }}
        groups={groups} multi={filters.multi} onToggle={filters.toggle}
        chips={chips} onRemoveChip={filters.removeChip} activeCount={filters.activeCount} filtered={filters.filtered} onClearAll={filters.clearAll}
        shown={list.length} total={data[view].length} loading={loading && !data[view].length}
        panelExtra={<div className="lt-group"><span className="lt-legend">Date</span><DateField aria-label="Filter by date" placeholder="Filter by date" value={date} onChange={(event) => filters.setScalar("date", event.target.value)} /></div>}>
        <TableExport name={view === "usage" ? "Usage history" : "Transfer history"} columns={view === "usage" ? USAGE_COLUMNS : TRANSFER_COLUMNS} rows={flatten(list)} disabled={loading && !data[view].length}
          filters={[...chips.map((chip) => ({ label: "Filter", value: chip.label })), { label: "Search", value: query.trim() }]} />
      </ListToolbar>
      <Tabs label="History view" value={view} onChange={changeView} items={[
        { value: "usage", label: "Usage", count: data.usage.length },
        { value: "transfers", label: "Transfers", count: data.transfers.length }
      ]} />
      <div style={{ paddingTop: 16 }}>
        {loadError && !data.usage.length && !data.transfers.length ? <ErrorState message={loadError} onRetry={load} />
          : loading && !data.usage.length && !data.transfers.length ? <LoadingState label="Loading history…" />
          : list.length === 0 ? <EmptyState title="Nothing to show">{data[view].length ? "No record matches this search or these filters." : EMPTY[view]}</EmptyState>
          : (
            <>
              <ul className="pl-shares" aria-label={view === "usage" ? "Usage history" : "Transfer history"}>
                {shown.map((entry) => (
                  <li key={entry.id} className="kg-row pl-share">
                    <div className="pl-share__head">
                      <strong className="pl-share__name">
                        {view === "usage"
                          ? (showKitchen && entry.kitchen ? entry.kitchen : formatDateTime(entry.when))
                          : <>{entry.from} <ArrowRight size={14} aria-hidden="true" /> {entry.to}</>}
                      </strong>
                      {view === "transfers" && <Badge variant={STATUS_VARIANT[entry.status] || "neutral"}>{entry.status}</Badge>}
                    </div>
                    <small style={{ color: "var(--muted)" }}>
                      {view === "usage" && showKitchen && entry.kitchen ? `${formatDateTime(entry.when)}` : view === "transfers" ? formatDateTime(entry.when) : ""}
                      {view === "usage" && entry.by ? `${showKitchen && entry.kitchen ? " · " : ""}Recorded by ${entry.by}` : ""}
                      {view === "usage" && entry.forDate ? ` · for ${entry.forDate}` : ""}
                    </small>
                    <ul className="pl-lines">
                      {entry.items.map((item, index) => (
                        <li key={`${item.name}:${index}`}><span>{item.name}</span><span className="pl-lines__qty">{item.qty}</span></li>
                      ))}
                    </ul>
                    {view === "transfers" && isSuperAdmin && isWaiting(entry) && (
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button type="button" className="kg-chip" disabled={Boolean(answeringId)} onClick={() => respond(entry, "accept")} title={`Accept for ${entry.to}`}>Accept</button>
                        <button type="button" className="kg-chip" disabled={Boolean(answeringId)} onClick={() => respond(entry, "reject")}>Reject</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {list.length > shown.length && (
                <div style={{ display: "flex", justifyContent: "center", paddingTop: 12 }}>
                  <button type="button" className="kg-chip" onClick={() => setPageState({ key: filterKey, limit: limit + PAGE })}>Show more ({list.length - shown.length} left)</button>
                </div>
              )}
            </>
          )}
      </div>
      {dialog}
      {recording && <UsageDialog kitchen={recording} onClose={() => setRecording(null)} onDone={() => { setRecording(null); load(); }} />}
    </Card>
  );
};
