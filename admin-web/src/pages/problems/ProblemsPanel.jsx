import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { api } from "../../api.js";
import { useKitchenRefetch } from "../../kitchenScope.js";
import { useToast } from "../../useToast.js";
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Field, LoadingState, Modal, Tabs } from "../../components/ui/index.jsx";
import TableExport from "../../components/TableExport.jsx";
import { ListToolbar } from "../../components/ListToolbar.jsx";
import { useListFilters } from "../../components/useListFilters.js";
import { applyMulti, buildChips, facetOptions } from "../../components/listFilters.js";
import { qtyText, reasonLabel, settleDefaults, settlePayload, shortfallFor, validateSettle } from "./problems.js";

/** Always a new tab, so the admin keeps the problems list open. */
const openPhoto = (url) => window.open(url, "_blank", "noopener");

const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;
const when = (value) => (value ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value)) : "—");
const EXPORT_COLUMNS = [
  { label: "Kitchen", value: (r) => r.godownId?.name || "Kitchen" },
  { label: "Order", value: (r) => r.orderNo || "" },
  { label: "Item", value: (r) => r.stockItemId?.name || "Item" },
  { label: "What went wrong", value: (r) => reasonLabel(r.reason) },
  { label: "Note", value: (r) => r.note || "" },
  { label: "Ordered", value: (r) => qtyText(r.orderedQtyBaseUnit, r) },
  { label: "Usable arrived", value: (r) => qtyText(r.receivedQtyBaseUnit, r) },
  { label: "Raised", value: (r) => when(r.raisedAt) },
  { label: "Raised by", value: (r) => r.raisedBy?.name || "" },
  { label: "Accepted", value: (r) => (r.status === "open" ? "" : qtyText(r.resolution?.acceptedQtyBaseUnit, r)) },
  { label: "Rest reordered", value: (r) => (r.status === "open" ? "" : r.resolution?.followUpOrderId ? "Yes" : "No") },
  { label: "Settled", value: (r) => (r.status === "open" ? "" : when(r.resolution?.settledAt)) },
  { label: "Settled by", value: (r) => (r.status === "open" ? "" : r.resolution?.settledBy?.name || "") }
];
// What each ticked filter reads from a delivery problem.
const PROBLEM_FACETS = { kitchen: (r) => r.godownId?.name || "", reason: (r) => r.reason || "" };
const STATUS_TABS = [{ value: "open", label: "Open" }, { value: "settled", label: "Settled" }];

/** Problems kitchens raised while receiving shared orders: see what arrived, accept a quantity, reorder the rest. */
export function ProblemsPanel() {
  const { showToast } = useToast();
  const [status, setStatus] = useState("open");
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [settling, setSettling] = useState(null); // { ticket, form }
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const filters = useListFilters({ multi: ["kitchen", "reason"] });

  const fetchTickets = useCallback((which) => api.get("/delivery-tickets", { params: { status: which } })
    .then((res) => { setTickets(res.data || []); setLoadError(""); })
    .catch((error) => setLoadError(errorMessage(error, "Failed to load delivery problems")))
    .finally(() => setLoading(false)), []);
  const load = useCallback(() => { setLoading(true); return fetchTickets(status); }, [fetchTickets, status]);
  useEffect(() => { fetchTickets(status); }, [fetchTickets, status]);
  useKitchenRefetch(load);

  const open = (ticket) => { setErrors({}); setSettling({ ticket, form: settleDefaults(ticket) }); };
  const set = (change) => setSettling((previous) => ({ ...previous, form: { ...previous.form, ...change } }));

  const settle = async (event) => {
    event.preventDefault();
    const found = validateSettle(settling.form, settling.ticket);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/delivery-tickets/${settling.ticket._id}/settle`, settlePayload(settling.form));
      showToast(data.resolution?.followUpOrderId ? "Settled; a follow-up order was opened for the kitchen" : "Settled", "success");
      setSettling(null);
      await load();
    } catch (error) {
      showToast(errorMessage(error, "Could not settle this problem."), "error");
      if (error?.response?.data?.code === "ALREADY_SETTLED") { setSettling(null); load(); }
    } finally {
      setBusy(false);
    }
  };

  // The search narrows first (kitchen, order, item or note); the ticked kitchens and reasons narrow further.
  const base = useMemo(() => {
    const needle = filters.query.trim().toLowerCase();
    return tickets.filter((row) => !needle || [row.godownId?.name, row.orderNo, row.stockItemId?.name, row.note, row.raisedBy?.name].some((text) => String(text || "").toLowerCase().includes(needle)));
  }, [tickets, filters.query]);
  const list = useMemo(() => applyMulti(base, filters.multi, PROBLEM_FACETS), [base, filters.multi]);
  const groups = useMemo(() => [
    { key: "kitchen", legend: "Kitchen", chip: "", options: facetOptions(base, PROBLEM_FACETS.kitchen) },
    { key: "reason", legend: "What went wrong", chip: "", options: facetOptions(base, PROBLEM_FACETS.reason, reasonLabel) },
  ], [base]);
  const chips = buildChips({ groups, multi: filters.multi });
  const ticket = settling?.ticket;
  const shortfall = ticket ? shortfallFor(ticket, settling.form.acceptedQty) : 0;

  return (
    <>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15 }}>Delivery problems</h3>
            <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>Raised by kitchens while receiving shared orders. Nothing enters their stock until you settle it.</p>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Tabs items={STATUS_TABS} value={status} onChange={(next) => { setStatus(next); filters.resetMulti(); }} label="Problem status" />
          </div>
        </div>
        {tickets.length > 0 && (
          <ListToolbar
            search={{ value: filters.query, onChange: filters.setQuery, label: "Search delivery problems", placeholder: "Search kitchen, order or item" }}
            groups={groups} multi={filters.multi} onToggle={filters.toggle}
            chips={chips} onRemoveChip={filters.removeChip} activeCount={filters.activeCount} filtered={filters.filtered} onClearAll={filters.clearAll}
            shown={list.length} total={tickets.length}>
            <TableExport name="Delivery problems" columns={EXPORT_COLUMNS} rows={list} disabled={list.length === 0}
              filters={[{ label: "Show", value: status === "open" ? "Open" : "Settled" }, ...chips.map((chip) => ({ label: "Filter", value: chip.label })), { label: "Search", value: filters.query.trim() }]} />
          </ListToolbar>
        )}
        {loadError && !tickets.length ? <ErrorState message={loadError} onRetry={load} />
          : loading && !tickets.length ? <LoadingState label="Loading problems…" />
          : list.length === 0 && tickets.length > 0 ? <EmptyState title="No problems match">Try a different search or fewer filters.</EmptyState>
          : tickets.length === 0 ? <EmptyState title={status === "open" ? "No open problems" : "Nothing settled yet"}>{status === "open" ? "Kitchens have not reported any delivery problems." : "Settled problems will be listed here."}</EmptyState>
          : (
            <DataTable cards>
              <thead><tr><th scope="col">Kitchen</th><th scope="col">Item</th><th scope="col">What went wrong</th><th scope="col">Ordered</th><th scope="col">Usable arrived</th><th scope="col">Raised</th><th scope="col" style={{ textAlign: "right" }}>{status === "open" ? "Action" : "Outcome"}</th></tr></thead>
              <tbody>
                {list.map((row) => (
                  <tr key={row._id}>
                    <td style={{ fontWeight: 650 }}>{row.godownId?.name || "Kitchen"}<div style={{ fontSize: 12, color: "var(--muted)" }}>{row.orderNo}</div></td>
                    <td>{row.stockItemId?.name || "Item"}</td>
                    <td>
                      <Badge variant={row.status === "open" ? "warn" : "neutral"}>{reasonLabel(row.reason)}</Badge>
                      {row.note && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>{row.note}</div>}
                      <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                        {row.details?.photos?.goods && <Button size="sm" variant="dark" onClick={() => openPhoto(row.details.photos.goods)}><ExternalLink size={14} /> Photo of goods</Button>}
                        {row.details?.photos?.label && <Button size="sm" variant="dark" onClick={() => openPhoto(row.details.photos.label)}><ExternalLink size={14} /> Photo of label</Button>}
                      </div>
                      {row.voiceNoteUrl && <audio controls src={row.voiceNoteUrl} preload="none" style={{ display: "block", marginTop: 6, height: 32, maxWidth: 260 }} aria-label="Voice note from the kitchen" />}
                    </td>
                    <td>{qtyText(row.orderedQtyBaseUnit, row)}</td>
                    <td>{qtyText(row.receivedQtyBaseUnit, row)}</td>
                    <td>{when(row.raisedAt)}<div style={{ fontSize: 12, color: "var(--muted)" }}>{row.raisedBy?.name}</div></td>
                    <td style={{ textAlign: "right" }}>
                      {row.status === "open"
                        ? <Button size="sm" onClick={() => open(row)}><CheckCircle2 size={14} /> Settle</Button>
                        : <div style={{ fontSize: 12 }}>Accepted {qtyText(row.resolution?.acceptedQtyBaseUnit, row)}{row.resolution?.followUpOrderId ? ", rest reordered" : ""}<div style={{ color: "var(--muted)" }}>{when(row.resolution?.settledAt)} · {row.resolution?.settledBy?.name}</div></div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
      </Card>

      {settling && (
        <Modal title={`Settle: ${ticket.stockItemId?.name || "Item"} for ${ticket.godownId?.name || "kitchen"}`} onClose={() => !busy && setSettling(null)} actions={(
          <>
            <Button variant="ghost" onClick={() => setSettling(null)} disabled={busy}>Cancel</Button>
            <Button type="submit" form="settle-form" disabled={busy}>{busy ? "Saving…" : "Settle"}</Button>
          </>
        )}>
          <form id="settle-form" onSubmit={settle} style={{ display: "grid", gap: 14 }}>
            <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
              {reasonLabel(ticket.reason)}. Ordered {qtyText(ticket.orderedQtyBaseUnit, ticket)}, usable arrived {qtyText(ticket.receivedQtyBaseUnit, ticket)}.{ticket.note ? ` Kitchen says: “${ticket.note}”` : ""}
            </p>
            <Field label={`Accept into the kitchen's stock (${ticket.stockItemId?.unitId?.symbol || "units"})`}>
              <input type="number" min="0" step="any" inputMode="decimal" value={settling.form.acceptedQty} autoFocus onChange={(e) => set({ acceptedQty: e.target.value })} aria-invalid={Boolean(errors.acceptedQty) || undefined} />
              {errors.acceptedQty && <small style={{ color: "var(--danger)" }}>{errors.acceptedQty}</small>}
            </Field>
            {shortfall > 0 && (
              <label className="checkbox">
                <input type="checkbox" checked={settling.form.reorder} onChange={(e) => set({ reorder: e.target.checked })} />
                <span>Open a follow-up order for the missing {qtyText(shortfall, ticket)}<small style={{ display: "block", color: "var(--muted)" }}>A normal shared order for this kitchen, which other kitchens may join.</small></span>
              </label>
            )}
            <Field label="Note for the record (optional)">
              <input type="text" value={settling.form.note} maxLength={500} placeholder="e.g. vendor replaces the rest on Monday" onChange={(e) => set({ note: e.target.value })} />
            </Field>
          </form>
        </Modal>
      )}
    </>
  );
}
