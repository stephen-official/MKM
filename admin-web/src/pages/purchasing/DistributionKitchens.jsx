import { Truck } from "lucide-react";
import { Button, DataTable } from "../../components/ui/index.jsx";
import { canDispatch, canDispatchLine, lineDelivery, lineLabel, requestedLabel } from "../sharedOrders/sharedOrders.js";
import { dispatchSummary } from "./purchasing.js";
import { WhatsAppIcon } from "../kitchens/WhatsAppIcon.jsx";

const idOf = (ref) => String(ref?._id || ref || "");
const qty = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
// A line's delivery as a coloured word (the admin look): grey until sent, blue on the way, green received, red with a problem.
const TONE = { "Not sent": "grey", "On the way": "blue", Received: "green", "Problem raised": "red", "Not delivered": "grey", "Not approved": "grey" };

/** A round send icon whose word opens above; the last one in a row opens leftwards (levels-icons). */
function SendIcon({ tip, ...rest }) {
  return (
    <Button variant="ghost" className="icon-tip icon-tip--up plan-icon plan-icon--edit" aria-label={tip} data-tip={tip} {...rest}>
      <Truck size={16} aria-hidden="true" />
    </Button>
  );
}

/**
 * Distribution after what arrived is checked (Anand, 2026-11-21): each kitchen first, with its items, where each one is, and a
 * send icon per item and per kitchen (Dispatch all stays in the footer). Then "Sent so far": every item totalled over the
 * kitchens. No supplier details here. The kitchen's send icon sits under its name. The sending itself stays in OrderDialog (onSendLine, onSendKitchen).
 */
export function DistributionKitchens({ order, busy, onSendLine, onSendKitchen, onRemind }) {
  const summary = dispatchSummary(order);
  return (
    <>
      <section className="po-section plan-kitchens-table" aria-label="Each kitchen">
        <h3>Each kitchen</h3>
        <DataTable cards className="table--compact levels-table plan-kitchens-table__grid po-dist__grid">
          {/* The Items heading names the columns of each kitchen's item list (Anand, 2026-11-21): Item · Qty · Status. */}
          <thead>
            <tr>
              <th scope="col">Kitchen</th>
              <th scope="col"><span className="po-dist__head"><span>Item</span><span>Qty</span><span>Status</span><span className="sr-only">Send</span></span></th>
            </tr>
          </thead>
          <tbody>
            {order.contributions.map((share) => {
              const kitchen = share.godownId?.name || "Kitchen";
              const waiting = onRemind && share.items.some((line) => lineDelivery(line, share) === "On the way");
              return (
                <tr key={share._id || idOf(share.godownId)}>
                  <td>
                    <strong>{kitchen}</strong>
                    {/* The kitchen's send button sits under its name (Anand, 2026-11-21). */}
                    {(canDispatch(order, share) || waiting) && (
                      <div className="po-dist__kitchen-send">
                        {canDispatch(order, share) && <SendIcon tip={`Send all to ${kitchen}`} disabled={busy} onClick={() => onSendKitchen(share)} />}
                        {/* Sent but not received yet: remind the kitchen on WhatsApp to tap Receive items (Anand, 2026-11-24). */}
                        {waiting && (
                          <Button variant="ghost" className="icon-tip icon-tip--up plan-icon wa-open" aria-label={`Remind ${kitchen} to receive`} data-tip={`Remind ${kitchen} to receive`} onClick={() => onRemind(share)}>
                            <WhatsAppIcon size={16} />
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                  <td>
                    <ul className="plan-items po-dist__items">
                      {share.items.map((line) => {
                        const state = lineDelivery(line, share);
                        const name = line.stockItemId?.name || "Item";
                        return (
                          <li key={`${idOf(line.stockItemId)}:${line.packId || "base"}`} className={line.rejectedAt ? "plan-items__line--rejected" : undefined}>
                            <span>{name}</span>
                            <span className="plan-items__qty">
                              {lineLabel(line)}
                              {requestedLabel(line) && <small> · asked for {requestedLabel(line)}</small>}
                            </span>
                            <span className={`levels-word products-status__tab--${TONE[state] || "grey"}`}>{state}</span>
                            <span className="po-dist__send">
                              {canDispatchLine(order, line, share) && (
                                <SendIcon tip={`Send ${name}`} disabled={busy} onClick={() => onSendLine(share, line)} />
                              )}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      </section>

      <section className="po-section" aria-label="Sent so far">
        <h3>Sent so far</h3>
        {summary.length === 0 ? <p className="po-hint">Nothing on this order is to be sent.</p> : (
        <DataTable cards className="table--compact levels-table po-dist__summary">
          <thead><tr><th scope="col">Item</th><th scope="col">To send</th><th scope="col">Sent</th><th scope="col">Not sent yet</th></tr></thead>
          <tbody>
            {summary.map((row) => (
              <tr key={row.productId}>
                <td><strong>{row.item}</strong></td>
                <td className="po-suppliers__qty">{qty(row.total)} {row.unit}</td>
                <td className="po-suppliers__qty">{qty(row.sent)} {row.unit}</td>
                <td className="po-suppliers__qty">
                  {row.left > 0 ? `${qty(row.left)} ${row.unit}` : <span className="levels-word products-status__tab--green">All sent</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
        )}
      </section>
    </>
  );
}
