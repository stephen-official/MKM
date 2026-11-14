import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { api } from "../../api.js";
import { actAs } from "../../kitchenScope.js";
import { useToast } from "../../useToast.js";
import { todayInBusinessTz, addDays } from "../../businessTime.js";
import { Banner, Button, DateField, EmptyState, ErrorState, LoadingState, Modal } from "../../components/ui/index.jsx";
import { stockQuantityLabel } from "../procurementPackaging.js";
import { NO_USAGE_LOOKBACK_DAYS, NO_USAGE_REASONS, isQuantityText, noUsagePayload, noUsageProblems, usableRows, usageLines, usagePayload, usageProblems } from "./usage.js";
import "./receive.css";

const errorText = (error, fallback) => error?.response?.data?.message || error?.response?.data?.error || fallback;

/* Record usage, or mark a day "no usage", for a kitchen (the kitchen app's Use screen, for a super admin).
   - Usage: POST /consumptions with the kitchen named in the body, the way an admin already may. The server deducts stock
     in one transaction and records the admin as the doer.
   - No usage: POST /usage-days/none is a kitchen-only job, so it is named with X-Act-As-Kitchen (actAs).
   Retry-safe like HungerHunt's Receive: one key per attempt (a repeat answers with the first result, never a second record),
   a guard against a double tap, and a fresh key only after a refusal (4xx). */
export function UsageDialog({ kitchen, onClose, onDone }) {
  const { showToast } = useToast();
  const today = todayInBusinessTz();
  const [mode, setMode] = useState("usage"); // usage | none
  const [date, setDate] = useState(today);
  const [rows, setRows] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [quantities, setQuantities] = useState({});
  const [none, setNone] = useState({ reason: "closed", note: "" });
  const [busy, setBusy] = useState(false);
  const tokenRef = useRef(crypto.randomUUID());
  const savingRef = useRef(false);

  // The stock list is this kitchen's, whatever the side menu shows: name it on the call.
  const fetchRows = useCallback(() => api.get("/godown-stocks", { headers: { "X-Kitchen-Id": kitchen._id } })
    .then(({ data }) => setRows(usableRows(Array.isArray(data) ? data : [])))
    .catch((error) => setLoadError(errorText(error, "Could not load this kitchen's stock."))), [kitchen._id]);
  useEffect(() => { fetchRows(); }, [fetchRows]);
  const retry = () => { setLoadError(""); setRows(null); fetchRows(); };

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (rows || []).filter((row) => !needle || String(row.stockItemId?.name || "").toLowerCase().includes(needle));
  }, [rows, query]);

  const problems = mode === "usage" ? usageProblems(rows || [], quantities, date, today) : noUsageProblems({ date, ...none }, today);
  const count = usageLines(rows || [], quantities).length;

  const submit = async () => {
    if (savingRef.current || problems.length) return;
    savingRef.current = true;
    setBusy(true);
    try {
      if (mode === "usage") {
        await api.post("/consumptions", usagePayload(kitchen._id, date, rows, quantities), { headers: { "Idempotency-Key": tokenRef.current } });
        showToast(`Usage recorded for ${kitchen.name}`, "success");
      } else {
        await api.post("/usage-days/none", noUsagePayload({ date, ...none }), actAs(kitchen._id));
        showToast(`${kitchen.name} marked as no usage`, "success");
      }
      onDone();
    } catch (error) {
      showToast(errorText(error, "Could not save. Check the connection and try again."), "error");
      if (error?.response?.status >= 400 && error.response.status < 500) tokenRef.current = crypto.randomUUID();
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal wide title={`${mode === "usage" ? "Record usage" : "No usage"} · ${kitchen.name}`} onClose={() => !busy && onClose()} actions={(
      <>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={submit} disabled={busy || problems.length > 0 || (mode === "usage" && !rows)}>{busy ? "Saving…" : mode === "usage" ? "Record usage" : "Mark no usage"}</Button>
      </>
    )}>
      <Banner variant="info">You are doing this for {kitchen.name}. It is recorded as done by you, and the kitchen will see it.</Banner>
      <div className="rv-chips" role="group" aria-label="What to record" style={{ margin: "12px 0" }}>
        <button type="button" className={mode === "usage" ? "is-on" : ""} aria-pressed={mode === "usage"} onClick={() => setMode("usage")}>Stock was used</button>
        <button type="button" className={mode === "none" ? "is-on" : ""} aria-pressed={mode === "none"} onClick={() => setMode("none")}>No usage on this day</button>
      </div>
      <div className="rv-field" style={{ marginBottom: 12 }}>
        <span className="rv-label">Day</span>
        <DateField value={date} max={today} min={mode === "none" ? addDays(today, -(NO_USAGE_LOOKBACK_DAYS - 1)) : undefined} aria-label="Day" onChange={(event) => setDate(event.target.value)} />
      </div>

      {mode === "none" ? (
        <div className="rv-items">
          <div className="rv-field">
            <span className="rv-label">Why was nothing used?</span>
            <div className="rv-chips" role="group" aria-label="Reason">
              {NO_USAGE_REASONS.map((option) => <button key={option.key} type="button" className={none.reason === option.key ? "is-on" : ""} aria-pressed={none.reason === option.key} onClick={() => setNone((previous) => ({ ...previous, reason: option.key }))}>{option.label}</button>)}
            </div>
          </div>
          <div className="rv-field">
            <span className="rv-label">{none.reason === "other" ? "What happened?" : "Note (optional)"}</span>
            <input type="text" value={none.note} maxLength={200} aria-label="Note" placeholder={none.reason === "other" ? "e.g. kitchen closed for repairs" : ""} onChange={(event) => setNone((previous) => ({ ...previous, note: event.target.value }))} />
          </div>
          <p className="rv-note">The kitchen cannot record usage on this day afterwards, until a correction is approved.</p>
        </div>
      ) : (
        <>
          <div style={{ position: "relative", display: "flex", alignItems: "center", marginBottom: 10 }}>
            <Search size={16} aria-hidden="true" style={{ position: "absolute", left: 12, color: "var(--muted)" }} />
            <input type="search" placeholder="Search items" aria-label="Search items" value={query} onChange={(event) => setQuery(event.target.value)} style={{ width: "100%", paddingLeft: 36 }} />
          </div>
          {loadError ? <ErrorState message={loadError} onRetry={retry} />
            : !rows ? <LoadingState label="Loading stock…" />
            : rows.length === 0 ? <EmptyState title="Nothing in stock">This kitchen has no stock to use.</EmptyState>
            : (
              <div className="rv-items" role="list" aria-label="Items">
                {shown.map((row) => (
                  <div key={row._id} role="listitem" className="kg-row rv-use">
                    <div className="rv-use__name"><strong>{row.stockItemId?.name || "Item"}</strong><span>{stockQuantityLabel(row.qtyBaseUnit, row.stockItemId, row.stockItemId?.unitId?.symbol || "")} in stock</span></div>
                    <label className="rv-use__qty">
                      <input type="text" inputMode="decimal" placeholder="0" aria-label={`Amount of ${row.stockItemId?.name || "item"} used`} value={quantities[row._id] ?? ""}
                        onChange={(event) => isQuantityText(event.target.value) && setQuantities((previous) => ({ ...previous, [row._id]: event.target.value }))} />
                      <span>{row.stockItemId?.unitId?.symbol || ""}</span>
                    </label>
                  </div>
                ))}
              </div>
            )}
        </>
      )}
      <p className="rv-count">{problems.length ? <>Still needed: {problems.join(", ")}</> : mode === "usage" ? <><strong>{count}</strong> {count === 1 ? "item" : "items"} to record</> : "Ready"}</p>
    </Modal>
  );
}
