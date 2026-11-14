import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { useKitchenColumn, useKitchenRefetch } from "../../kitchenScope.js";
import { kitchenForJob } from "../../kitchenPrompt.js";
import { useFeatureFlags } from "../../features/FeatureFlagsContext.js";
import { formatDateTime } from "../../businessTime.js";
import { Badge, Card, DateField, EmptyState, ErrorState, LoadingState, Tabs } from "../../components/ui/index.jsx";
import { filterEntries, transferEntries, usageEntries } from "./storeHistory.js";
import { UsageDialog } from "./UsageDialog.jsx";
import "../planning/planning.css";

const PAGE = 50;
const STATUS_VARIANT = { accepted: "success", rejected: "alert", pending: "warn" };
const SOURCES = { usage: { path: "/consumptions", build: usageEntries }, transfers: { path: "/transfers", build: transferEntries } };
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
  const [query, setQuery] = useState("");
  const [date, setDate] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [recording, setRecording] = useState(null); // { _id, name }: the kitchen a usage job is being done for
  const { isSuperAdmin } = useFeatureFlags();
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

  // The kitchen chosen in the side menu, else ask "Which kitchen is this for?" (it backs out to nothing).
  const startUsage = async () => {
    const kitchenId = await kitchenForJob();
    if (!kitchenId) return;
    let name = "";
    try { name = ((await api.get("/inventory/godowns")).data || []).find((row) => String(row._id) === kitchenId)?.name || ""; } catch { /* the dialog still says "this kitchen" */ }
    setRecording({ _id: kitchenId, name: name || "this kitchen" });
  };

  const list = useMemo(() => filterEntries(data[view], { query, date }), [data, view, query, date]);
  const shown = list.slice(0, limit);
  const reset = (change) => (...args) => { change(...args); setLimit(PAGE); };

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15 }}>History</h3>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>Usage and transfers, newest first, for the kitchen chosen in the side menu.</p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
            <Search size={16} aria-hidden="true" style={{ position: "absolute", left: 12, color: "var(--muted)" }} />
            <input type="search" placeholder="Search items or kitchens" aria-label="Search items or kitchens" value={query} onChange={(event) => reset(setQuery)(event.target.value)} style={{ width: 210, paddingLeft: 36 }} />
          </div>
          {isSuperAdmin && <button type="button" className="kg-chip" onClick={startUsage}>Record usage</button>}
          <DateField aria-label="Filter by date" placeholder="Filter by date" value={date} onChange={(event) => reset(setDate)(event.target.value)} />
          {date && <button type="button" className="kg-chip" onClick={() => reset(setDate)("")}>Clear</button>}
        </div>
      </div>
      <Tabs label="History view" value={view} onChange={reset(setView)} items={[
        { value: "usage", label: "Usage", count: data.usage.length },
        { value: "transfers", label: "Transfers", count: data.transfers.length }
      ]} />
      <div style={{ paddingTop: 16 }}>
        {loadError && !data.usage.length && !data.transfers.length ? <ErrorState message={loadError} onRetry={load} />
          : loading && !data.usage.length && !data.transfers.length ? <LoadingState label="Loading history…" />
          : list.length === 0 ? <EmptyState title="Nothing to show">{data[view].length ? "No record matches this search or date." : EMPTY[view]}</EmptyState>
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
                  </li>
                ))}
              </ul>
              {list.length > shown.length && (
                <div style={{ display: "flex", justifyContent: "center", paddingTop: 12 }}>
                  <button type="button" className="kg-chip" onClick={() => setLimit((current) => current + PAGE)}>Show more ({list.length - shown.length} left)</button>
                </div>
              )}
            </>
          )}
      </div>
      {recording && <UsageDialog kitchen={recording} onClose={() => setRecording(null)} onDone={() => { setRecording(null); load(); }} />}
    </Card>
  );
};
