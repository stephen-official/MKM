import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle, XCircle } from "lucide-react";
import { api } from "../api.js";
import { useKitchenRefetch } from "../kitchenScope.js";
import { useToast } from "../useToast.js";
import {
  Banner, Button, DataTable, DetailPanel, EmptyState, ErrorState, Field, LoadingState, Meta, PageHeader,
  RailItem, RailList, SplitView, StatusBadge, DateField } from "../components/ui/index.jsx";
import { useConfirm } from "../components/ui/useConfirm.jsx";
import TableExport from "../components/TableExport.jsx";
import { ListToolbar } from "../components/ListToolbar.jsx";
import { useListFilters } from "../components/useListFilters.js";
import { applyMulti, buildChips, facetOptions } from "../components/listFilters.js";
import { errMsg, fmtDate, fmtDateTime, fmtTime, formatQty, inDateRange } from "./shared/format.js";

// What each ticked filter reads from a request.
const REQUEST_FACETS = { kitchen: (r) => r.godownId?.name || "", status: (r) => r.status || "", by: (r) => r.userId?.name || r.requestedBy || "" };
const PAGE = 100;
const rowStyle = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 };
const mutedStyle = { color: "var(--muted)", fontSize: 12 };

const qtyOf = (item) => item.qtyBaseUnit || item.quantity || 0;
const unitOf = (item) => item.stockItemId?.unitId?.symbol || item.unit || "";
const targetOf = (req) => (req.targetDate ? fmtDate(req.targetDate) : "Immediate");

// The standard Export: one row per requested item, with the request's details repeated so Excel can sort and filter.
const lineRows = (requests) => requests.flatMap((req) => (req.items || []).map((item) => ({ req, item })));
const EXPORT_COLUMNS = [
  { label: "Date", value: ({ req }) => fmtDate(req.createdAt) },
  { label: "Target Date", value: ({ req }) => targetOf(req) },
  { label: "Godown", value: ({ req }) => req.godownId?.name || "" },
  { label: "Requested By", value: ({ req }) => req.userId?.name || "" },
  { label: "Reason", value: ({ req }) => req.reason || "" },
  { label: "Status", value: ({ req }) => req.status || "" },
  { label: "Item", value: ({ item }) => item.stockItemId?.name || "" },
  { label: "Quantity", value: ({ item }) => qtyOf(item), type: "number" },
  { label: "Unit", value: ({ item }) => unitOf(item) }
];

export const RequestsPage = () => {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();

  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const filters = useListFilters({ multi: ["kitchen", "status", "by"], scalar: ["from", "to"] });
  const searchQuery = filters.query;
  const fromDate = filters.scalar.from;
  const toDate = filters.scalar.to;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [pageState, setPageState] = useState({ key: "", limit: PAGE });
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const res = await api.get("/requests");
      if (mine !== seq.current) return;
      setRequests(res.data || []);
      setError("");
    } catch (err) {
      if (mine !== seq.current) return;
      const message = errMsg(err, "Failed to load requests");
      setError(message);
      showToast(message, "error");
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);
  useKitchenRefetch(load);

  // The search and dates narrow first; the ticked kitchens, statuses and people narrow further. The panel's options come from what is left.
  const base = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests
      .filter((r) => inDateRange(r.createdAt, fromDate, toDate))
      .filter(
        (r) =>
          !q ||
          r.requestedBy?.toLowerCase().includes(q) ||
          r.userId?.name?.toLowerCase().includes(q) ||
          r.godownId?.name?.toLowerCase().includes(q) ||
          r.reason?.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        if ((a.status === "pending") !== (b.status === "pending")) return a.status === "pending" ? -1 : 1;
        return new Date(b.createdAt) - new Date(a.createdAt);
      });
  }, [requests, fromDate, toDate, searchQuery]);
  const rows = useMemo(() => applyMulti(base, filters.multi, REQUEST_FACETS), [base, filters.multi]);
  const groups = useMemo(() => [
    { key: "kitchen", legend: "Kitchen", chip: "", options: facetOptions(base, REQUEST_FACETS.kitchen) },
    { key: "status", legend: "Status", chip: "", options: facetOptions(base, REQUEST_FACETS.status) },
    { key: "by", legend: "Requested by", chip: "By", options: facetOptions(base, REQUEST_FACETS.by) },
  ], [base]);
  const chips = buildChips({ groups, multi: filters.multi, scalar: filters.scalar, scalarLabels: { from: (v) => `From ${v}`, to: (v) => `To ${v}` } });
  // How many show: back to the first page whenever a filter changes (the count belongs to one filter set).
  const filterKey = JSON.stringify([filters.query, filters.multi, filters.scalar]);
  const limit = pageState.key === filterKey ? pageState.limit : PAGE;

  const active = rows.find((r) => r._id === selectedId) || rows[0] || null;
  const activeId = active?._id;
  useEffect(() => { setNote(""); }, [activeId]);

  const decide = async (action) => {
    const approve = action === "approve";
    const count = (active.items || []).length;
    const ok = await confirm({
      title: approve ? "Approve this request?" : "Reject this request?",
      message: approve
        ? `${count} ${count === 1 ? "item" : "items"} will be deducted from ${active.godownId?.name || "the kitchen"}'s stock and recorded as consumption. This cannot be undone.`
        : `The request for ${count} ${count === 1 ? "item" : "items"} is rejected and ${active.godownId?.name || "the kitchen"} is told. This cannot be undone.`,
      confirmLabel: approve ? "Approve" : "Reject",
      variant: approve ? "primary" : "danger"
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.post(`/requests/${active._id}/${action}`, { note: note.trim() || undefined });
      showToast(approve ? "Request approved" : "Request rejected", "success");
      setNote("");
      await load();
    } catch (err) {
      showToast(errMsg(err, "Action failed"), "error"); // note stays for a retry
    } finally {
      setBusy(false);
    }
  };

  const filtered = filters.filtered;
  const pending = active?.status === "pending";

  const rail = (
    <RailList
      title={filtered ? "Search results" : "Recent records"}
      count={rows.length}
      loading={loading}
      empty={
        error ? (
          <ErrorState message={error} onRetry={load} />
        ) : (
          <EmptyState title={filtered ? "No matching requests" : "No requests yet"}>
            {filtered ? "Adjust the search or date range." : "Consumption requests from kitchens will appear here."}
          </EmptyState>
        )
      }
    >
      {rows.slice(0, limit).map((r) => (
        <RailItem key={r._id} active={active?._id === r._id} onClick={() => setSelectedId(r._id)}>
          <div style={rowStyle}>
            <strong>{r.godownId?.name || "Main hub"}</strong>
            <span style={mutedStyle}>{fmtTime(r.createdAt)}</span>
          </div>
          <div style={{ ...rowStyle, marginTop: 6 }}>
            <span style={mutedStyle}>{fmtDate(r.createdAt)} · {r.items?.length || 0} items · {r.userId?.name || "Admin"}</span>
            <StatusBadge status={r.status} />
          </div>
        </RailItem>
      ))}
      {rows.length > limit && (
        <Button variant="ghost" size="sm" onClick={() => setPageState({ key: filterKey, limit: limit + PAGE })}>
          Show more ({rows.length - limit} left)
        </Button>
      )}
    </RailList>
  );

  let detail;
  if (loading) detail = <LoadingState label="Loading requests…" />;
  else if (!active) detail = <EmptyState title={error ? "Requests could not be loaded" : "No matching requests found"} />;
  else {
    detail = (
      <DetailPanel
        head={
          <>
            <Meta label="Status"><StatusBadge status={active.status} /></Meta>
            <Meta label="Target date">{targetOf(active)}</Meta>
            <Meta label="Raised">{fmtDateTime(active.createdAt)}</Meta>
            <Meta label="Requested by" align="end">
              {active.userId?.name || "Admin"}
              {active.godownId?.name && <span style={{ ...mutedStyle, display: "block", fontWeight: 400 }}>{active.godownId.name}</span>}
            </Meta>
          </>
        }
        foot={
          <>
            <span style={{ marginRight: "auto" }}>
              <TableExport name="Request" columns={EXPORT_COLUMNS} rows={lineRows([active])} disabled={!(active.items || []).length}
                filters={[{ label: "Godown", value: active.godownId?.name || "" }, { label: "Raised", value: fmtDate(active.createdAt) }]} />
            </span>
            {pending ? (
              <>
                <Button variant="danger" disabled={busy} onClick={() => decide("reject")}>
                  <XCircle size={16} /> Reject
                </Button>
                <Button disabled={busy} onClick={() => decide("approve")}>
                  <CheckCircle size={16} /> {busy ? "Saving…" : "Approve Request"}
                </Button>
              </>
            ) : (
              <span style={mutedStyle}>Admin note: {active.adminDecision || "No note provided"}</span>
            )}
          </>
        }
      >
        {active.reason && <Banner variant="info">Reason: {active.reason}</Banner>}
        {pending && (
          <Field label="Decision note (optional)">
            <input type="text" value={note} maxLength={200} placeholder="Shown to the kitchen with your decision" onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
        <DataTable>
          <thead>
            <tr>
              <th scope="col">Stock item</th>
              <th scope="col" style={{ textAlign: "right" }}>Quantity</th>
            </tr>
          </thead>
          <tbody>
            {(active.items || []).map((item, idx) => (
              <tr key={idx}>
                <td><strong>{item.stockItemId?.name || "Unknown item"}</strong></td>
                <td style={{ textAlign: "right" }}>{formatQty(qtyOf(item))} {unitOf(item)}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </DetailPanel>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <PageHeader
        title="Usage Approvals"
        subtitle="Approve or reject kitchen requests to record stock usage."
      />

      <ListToolbar
        search={{ value: filters.query, onChange: filters.setQuery, label: "Search requests", placeholder: "Search requests…" }}
        groups={groups} multi={filters.multi} onToggle={filters.toggle}
        chips={chips} onRemoveChip={filters.removeChip} activeCount={filters.activeCount} filtered={filters.filtered} onClearAll={filters.clearAll}
        shown={rows.length} total={requests.length} loading={loading && !requests.length}
        panelExtra={(
          <div className="lt-group">
            <span className="lt-legend">Dates</span>
            <div style={{ display: "grid", gap: 8 }}>
              <DateField aria-label="From date" value={fromDate} max={toDate || undefined} onChange={(e) => filters.setScalar("from", e.target.value)} />
              <DateField aria-label="To date" value={toDate} min={fromDate || undefined} onChange={(e) => filters.setScalar("to", e.target.value)} />
            </div>
          </div>
        )}>
        <TableExport name="Requests" columns={EXPORT_COLUMNS} rows={lineRows(rows)} disabled={!rows.length}
          filters={[...chips.map((chip) => ({ label: "Filter", value: chip.label })), { label: "Search", value: searchQuery.trim() }]} />
      </ListToolbar>
      <SplitView rail={rail}>{detail}</SplitView>
      {dialog}
    </div>
  );
};
