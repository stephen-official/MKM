import { Fragment } from "react";
import { Check, ClipboardCheck, X } from "lucide-react";
import { Button, DataTable } from "../../components/ui/index.jsx";

const qty = (value) => (Number.isFinite(value) ? Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 }) : "–");

/** A round icon on an item's row: ✓ arrived in full (green), ✕ did not come (red). The last one's word opens leftwards. */
function RowIcon({ tip, icon: Glyph, tone, ...rest }) {
  return (
    <Button variant="ghost" className={`icon-tip icon-tip--up plan-icon plan-icon--${tone}`} aria-label={tip} data-tip={tip} {...rest}>
      <Glyph size={16} aria-hidden="true" />
    </Button>
  );
}

/**
 * Distribution › Yet to receive (Anand, 2026-11-21): what arrived from the suppliers, item by item in its base unit. Each row starts
 * on what was ordered; ✓ puts it back to that, ✕ marks it as not come, or type what came. A short item shows each kitchen's share
 * (suggested in proportion to what it asked for) and every share can be changed. Approving happens in the popup's footer.
 * `plan` comes from arrivalPlan(order, edits); `onReceived(productId, text)` and `onSplit(productId, lineKey, text)` change edits.
 * Each item can be approved on its own (Anand, 2026-11-21): `onApprove(row, how)` with how "full" (✓ arrived in full), "none"
 * (✕ did not come) or "typed" (the amount and split as typed). A checked row is locked and shows what was recorded.
 */
// "Approved", not "Received" (Anand, 2026-11-21): the kitchens have not received anything yet.
const CHECKED = { full: { label: "Approved", tone: "green" }, short: { label: "Approved · short", tone: "amber" }, none: { label: "Did not come", tone: "red" } };

export function ArrivalCheck({ plan, busy, onReceived, onSplit, onApprove }) {
  return (
    <section className="po-section po-arrival" aria-label="What arrived">
      <h3>What arrived</h3>
      <p className="po-hint">Everything starts as arrived in full. Approve each item with ✓, mark it ✕ if it did not come, or type what came and approve that. Kitchens get their share when you send it.</p>
      <DataTable cards className="table--compact levels-table po-arrival__grid">
        <thead><tr><th scope="col">Item</th><th scope="col">Ordered</th><th scope="col">Arrived</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {plan.rows.map((row) => (row.checked ? (
            <tr key={row.productId} className="po-arrival__row--checked">
              <td><strong>{row.item}</strong>{row.extra > 0 && <div className="levels-sub">{qty(row.extra)} {row.unit} extra · not sent</div>}</td>
              <td className="po-suppliers__qty">{qty(row.ordered)} {row.unit}</td>
              <td className="po-suppliers__qty">{qty(row.received)} {row.unit}</td>
              <td>
                {(() => { const word = CHECKED[row.received <= 0 ? "none" : row.short ? "short" : "full"]; return <span className={`levels-word products-status__tab--${word.tone}`}>{word.label}</span>; })()}
              </td>
            </tr>
          ) : (
            <Fragment key={row.productId}>
              <tr className={row.short ? "po-arrival__row--short" : undefined}>
                <td>
                  <strong>{row.item}</strong>
                  {row.short && <div className="levels-sub po-arrival__note">{row.received > 0 ? `${qty(row.ordered - row.received)} ${row.unit} short` : "Did not come"}</div>}
                  {row.extra > 0 && <div className="levels-sub">{qty(row.extra)} {row.unit} extra · not sent</div>}
                </td>
                <td className="po-suppliers__qty">{qty(row.ordered)} {row.unit}</td>
                <td>
                  <label className="po-price">
                    <input type="number" inputMode="decimal" min="0" step="any" value={Number.isFinite(row.received) ? row.received : ""} disabled={busy}
                      aria-label={`${row.item} arrived, in ${row.unit || "units"}`} onChange={(e) => onReceived(row.productId, e.target.value)} />
                    <small>{row.unit}</small>
                  </label>
                </td>
                <td>
                  <div className="row-actions levels-icons">
                    {(row.short || row.extra > 0) && !row.problem && row.received > 0 && (
                      <RowIcon tip="Approve what came" icon={ClipboardCheck} tone="edit" disabled={busy} onClick={() => onApprove(row, "typed")} />
                    )}
                    <RowIcon tip="Did not come" icon={X} tone="reject" disabled={busy} onClick={() => onApprove(row, "none")} />
                    <RowIcon tip="Arrived in full" icon={Check} tone="approve" disabled={busy} onClick={() => onApprove(row, "full")} />
                  </div>
                </td>
              </tr>
              {row.short && (
                <tr className="po-arrival__split">
                  <td colSpan={4}>
                    <ul className="po-arrival__shares" aria-label={`${row.item}: each kitchen's share`}>
                      {row.lines.map((line) => (
                        <li key={line.key}>
                          <span>{line.kitchen}{line.packSize ? ` · ${line.packName}` : ""}</span>
                          <small>asked {qty(line.asked)} {row.unit}</small>
                          <label className="po-price">
                            <span aria-hidden="true">gets</span>
                            <input type="number" inputMode="decimal" min="0" step="any" disabled={busy || row.received <= 0}
                              value={Number.isFinite(row.split[line.key]) ? row.split[line.key] : ""} aria-label={`${line.kitchen} gets, in ${row.unit || "units"}`}
                              onChange={(e) => onSplit(row.productId, line.key, e.target.value)} />
                            <small>{row.unit}</small>
                          </label>
                        </li>
                      ))}
                    </ul>
                    {row.problem ? <p className="pl-error" role="alert">{row.problem}</p>
                      : row.leftover > 0 ? <p className="po-hint">{qty(row.leftover)} {row.unit} left over · not sent</p> : null}
                  </td>
                </tr>
              )}
              {!row.short && row.problem && (
                <tr><td colSpan={4}><p className="pl-error" role="alert">{row.problem}</p></td></tr>
              )}
            </Fragment>
          )))}
        </tbody>
      </DataTable>
    </section>
  );
}
