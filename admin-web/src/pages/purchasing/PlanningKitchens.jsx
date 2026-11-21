import { useMemo, useState } from "react";
import { Ban, Check, Edit3, Plus, Search, X } from "lucide-react";
import { Button, DataTable } from "../../components/ui/index.jsx";
import { FilterButton, StatusWords } from "../../components/StatusWords.jsx";
import { canApprove, canRejectShare, lineLabel, requestedLabel } from "../sharedOrders/sharedOrders.js";
import { KITCHEN_WORDS, kitchenRows, kitchenWord } from "./purchasing.js";

const idOf = (ref) => String(ref?._id || ref || "");
const WORD_OF = Object.fromEntries(KITCHEN_WORDS.map((word) => [word.value, word]));

/** A round icon whose word opens above (the table box would cut off a word below its last row); the last one opens leftwards. */
/* `tone` gives the icon its accent (Anand, 2026-11-20): edit blue, reject red, approve green. */
function RowIcon({ tip, icon: Glyph, tone, ...rest }) {
  return (
    <Button variant="ghost" className={`icon-tip icon-tip--up plan-icon plan-icon--${tone}`} aria-label={tip} data-tip={tip} {...rest}>
      <Glyph size={16} aria-hidden="true" />
    </Button>
  );
}

/**
 * A Planning order's kitchens as a table (Anand, 2026-11-20): one row per kitchen with its items listed, and Change items · Reject ·
 * Approve for the whole kitchen, or the decision once made. Status words (All · Waiting · Approved · Rejected), a Filters popup by
 * kitchen and a search over kitchen and item names sit above it. The actions themselves stay in OrderDialog.
 */
export function PlanningKitchens({ order, superAdmin, busy, approvable, onEdit, onReject, onApprove, onAdd }) {
  const [word, setWord] = useState("all");
  const [kitchens, setKitchens] = useState(null); // null = every kitchen ticked
  const [query, setQuery] = useState("");
  const boxes = useMemo(() => (order.contributions || []).map((share) => ({ value: idOf(share.godownId), label: share.godownId?.name || "Kitchen" }))
    .sort((a, b) => a.label.localeCompare(b.label)), [order.contributions]);
  const allIds = boxes.map((box) => box.value);
  const ticked = kitchens ?? allIds;
  const { rows, counts } = kitchenRows(order, { word, kitchens, query });
  const perKitchen = Object.fromEntries((order.contributions || []).map((share) => [idOf(share.godownId), (share.items || []).length]));

  return (
    <section className="po-section plan-kitchens-table" aria-label="Each kitchen">
      <div className="po-suppliers__head">
        <h3>Each kitchen</h3>
        {onAdd && <RowIcon tip="Add items for a kitchen" icon={Plus} tone="edit" disabled={busy} onClick={onAdd} />}
      </div>
      <StatusWords label="Show kitchens" tabs={KITCHEN_WORDS.map((entry) => ({ ...entry, count: counts[entry.value] }))} value={word} onChange={setWord}>
        {/* Always there (Anand, 2026-11-20), listing every kitchen on this order, even when there is only one. */}
        <FilterButton boxes={boxes} resetTo={allIds} heading="Show kitchens" ticked={ticked} counts={perKitchen} custom={kitchens !== null}
          onChange={(next) => setKitchens(allIds.every((id) => next.includes(id)) ? null : next)} />
      </StatusWords>
      <label className="ks-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Search kitchens and items" placeholder="Kitchen or item" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && <button type="button" aria-label="Clear search" onClick={() => setQuery("")}><X size={16} aria-hidden="true" /></button>}
      </label>

      {rows.length === 0 ? (
        <p className="po-hint">{query.trim() || kitchens !== null ? "No kitchen matches. Try a different search or tick more kitchens." : `No kitchen is under ${WORD_OF[word]?.label || "this"}.`}</p>
      ) : (
        <DataTable cards className="table--compact levels-table plan-kitchens-table__grid">
          <thead>
            <tr><th scope="col">Kitchen</th><th scope="col">Items</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {rows.map((share) => {
              const kitchenId = idOf(share.godownId);
              const kitchen = share.godownId?.name || "Kitchen";
              const state = kitchenWord(share);
              const canEdit = superAdmin && canApprove(order) && state === "waiting";
              const canReject = canRejectShare(order, share);
              const canOk = approvable && state === "waiting" && (share.items || []).some((line) => !line.rejectedAt);
              return (
                <tr key={share._id || kitchenId}>
                  <td>
                    <strong>{kitchen}</strong>
                    {share.adminChange && <div className="levels-sub">Changed by you · kitchen has not looked yet</div>}
                    {share.note && <div className="levels-sub">Note: {share.note}</div>}
                    {share.rejectedAt && share.rejectionReason && <div className="levels-sub plan-kitchens-table__reason">Rejected: {share.rejectionReason}</div>}
                  </td>
                  <td>
                    <ul className="plan-items">
                      {(share.items || []).map((line) => (
                        <li key={`${idOf(line.stockItemId)}:${line.packId || "base"}`} className={line.rejectedAt ? "plan-items__line--rejected" : undefined}>
                          <span>{line.stockItemId?.name || "Item"}</span>
                          <span className="plan-items__qty">
                            {lineLabel(line)}
                            {requestedLabel(line) && <small> · asked for {requestedLabel(line)}</small>}
                            {line.rejectedAt && <small> · not approved{line.rejectionReason ? `: ${line.rejectionReason}` : ""}</small>}
                            {!line.rejectedAt && line.approvedAt && state === "waiting" && <small className="plan-items__ok"> · approved</small>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td>
                    {state === "waiting" ? (
                      <div className="row-actions levels-icons">
                        {canEdit && <RowIcon tip="Change items" icon={Edit3} tone="edit" disabled={busy} onClick={() => onEdit(share)} />}
                        {canReject && <RowIcon tip="Reject kitchen" icon={Ban} tone="reject" disabled={busy} onClick={() => onReject(share, kitchenId, kitchen)} />}
                        {canOk && <RowIcon tip="Approve kitchen" icon={Check} tone="approve" disabled={busy} onClick={() => onApprove(kitchenId, kitchen)} />}
                      </div>
                    ) : (
                      <span className={`levels-word products-status__tab--${WORD_OF[state].tone}`}>{WORD_OF[state].label}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
    </section>
  );
}
