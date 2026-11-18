import { useEffect, useState } from "react";
import { Ban, Check, CheckCheck, CheckCircle2, Clock, Edit3, Lock, Pencil, Save, ShoppingCart, Truck, X } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { Badge, Banner, Button, DataTable, DateField, Field, Modal, Select } from "../../components/ui/index.jsx";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import {
  allSharesApproved, canAdjustLine, canApprove, canCancel, canComplete, canDispatch, canDispatchAll, canDispatchLine, canMarkOrdered,
  canRejectLine, canRejectShare, canSetPurchaseDetails, dispatchActionLabel, editableQuantity, eventActor, eventText, hasLiveItems,
  lineDelivery, lineLabel, orderStage, owedText, requestedLabel, shareStage, sourceLabel,
} from "../sharedOrders/sharedOrders.js";
import { allItems, closingRange, dayText, kitchenCount, timeLeft } from "../planning/planning.js";
import { KitchenItemsEditor } from "../planning/KitchenItemsEditor.jsx";
import { ClosingTimeDialog } from "../planning/ClosingTimeDialog.jsx";
import { isLate, orderName } from "./purchasing.js";

const BASE = "/procurement/collaborative-purchase-orders";
const errorMessage = (error, fallback) => error?.response?.data?.message || error?.response?.data?.error || fallback;
const when = (value, withTime = false) => (value ? new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "numeric", minute: "2-digit" } : {})
}).format(new Date(value)) : "—");
const STAGE_VARIANT = { "Not approved": "neutral", "Not delivered": "neutral", "Needs approval": "warn", "Place order": "warn", "Needs to be dispatched": "warn", "Incomplete dispatch": "warn", Dispatched: "info", "Partly received": "info", "Problem to settle": "alert", Delivered: "success", Completed: "success", Cancelled: "neutral" };
const DELIVERY_VARIANT = { "Not approved": "neutral", "Not delivered": "neutral", "Not sent": "neutral", "On the way": "info", "Problem raised": "warn", Received: "success" };
const idOf = (ref) => String(ref?._id || ref || "");

/** A round icon button whose word shows on hover or focus. `up` puts the word above (buttons at the bottom of the popup). */
function Icon({ tip, icon: Glyph, up = false, size = 18, className = "", ...rest }) {
  return (
    <Button className={`icon-tip${up ? " icon-tip--up" : ""} po-icon ${className}`} aria-label={tip} data-tip={tip} {...rest}>
      <Glyph size={size} aria-hidden="true" />
    </Button>
  );
}

/**
 * Purchasing › one order, opened from its card (Anand, 2026-11-18). Everything that used to live on the Planning cards and the
 * Shared orders panel: the ordering window (Close now, Change time), each kitchen's items (approve, change quantity, reject,
 * super-admins change a kitchen's items), supplier / invoice / expiry, Mark as ordered, Dispatch, Cancel, Mark complete and
 * the history. The smaller popups open beside this one, never inside it (the glass would trap their position).
 */
export function OrderDialog({ order, now, superAdmin, products, onChanged, onClose }) {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(null); // { events } | { error }
  const [historyRetry, setHistoryRetry] = useState(0);
  const [suppliers, setSuppliers] = useState([]);
  const [rejecting, setRejecting] = useState(null); // { path, body, title, confirmLabel, success, detail, note }
  const [adjusting, setAdjusting] = useState(null); // a line whose quantity is being changed
  const [editing, setEditing] = useState(null); // the share whose items a super-admin is changing
  const [closingTime, setClosingTime] = useState(false);

  const productIdOf = (line) => idOf(line.stockItemId);
  const savedExpiry = Object.fromEntries((order.expiryByProduct || []).map((entry) => [idOf(entry.stockItemId), entry.expiryDate]));
  const savedOverrides = Object.fromEntries((order.supplierByProduct || []).map((entry) => [idOf(entry.stockItemId), idOf(entry.supplierId)]));
  const saved = { supplierId: order.supplierId || "", invoiceNo: order.invoiceNo || "", expiry: savedExpiry, overrides: savedOverrides };
  const [purchase, setPurchaseState] = useState(saved);
  const setPurchase = (change) => setPurchaseState((current) => ({ ...current, ...change }));
  const purchaseDirty = purchase.supplierId !== saved.supplierId || purchase.invoiceNo !== saved.invoiceNo
    || (order.combinedItems || []).some((line) => (purchase.expiry[productIdOf(line)] || "") !== (saved.expiry[productIdOf(line)] || "")
      || (purchase.overrides[productIdOf(line)] || "") !== (saved.overrides[productIdOf(line)] || ""));

  useEffect(() => { api.get("/suppliers").then((res) => setSuppliers(res.data || [])).catch(() => setSuppliers([])); }, []);
  // The history is re-read whenever the order changes (each action reloads the list, which hands a fresh order here).
  useEffect(() => {
    let active = true;
    api.get(`${BASE}/${order._id}`)
      .then(({ data }) => { if (active) setHistory({ events: data.events || [] }); })
      .catch((error) => { if (active) setHistory({ error: errorMessage(error, "Could not load order history") }); });
    return () => { active = false; };
  }, [order, historyRetry]);

  /** Runs one action, optionally after a plain-words check, then reloads so every tab and count is current. */
  const run = async (request, success, question) => {
    if (busy) return false;
    if (question && !(await confirm(question))) return false;
    setBusy(true);
    let done = false;
    try {
      await request();
      showToast(success, "success");
      done = true;
    } catch (error) {
      showToast(errorMessage(error, "That did not work. Reload and try again."), "error");
    } finally {
      setBusy(false);
      await onChanged();
    }
    return done;
  };
  const act = (path, body, success, question) => run(
    () => (path === "status" || path === "purchase" ? api.patch(`${BASE}/${order._id}/${path}`, body) : api.post(`${BASE}/${order._id}/${path}`, body)),
    success, question,
  );
  const askReason = (path, body, title, confirmLabel, success, detail = "") => setRejecting({ path, body, title, confirmLabel, success, detail, note: "" });
  const sendRejection = async () => {
    const reason = rejecting.note.trim();
    if (reason && await act(rejecting.path, { ...rejecting.body, reason }, rejecting.success)) setRejecting(null);
  };
  const sendAdjustment = async () => {
    const quantity = Number(adjusting.quantity);
    if (!(quantity > 0)) return;
    // "base" names the loose line alone; without it the backend would act on the same product's pack lines too.
    const body = { godownId: adjusting.godownId, stockItemId: adjusting.stockItemId, packId: adjusting.packId || "base", quantity };
    if (await act("adjust", body, `${adjusting.name} quantity changed and approved`)) setAdjusting(null);
  };
  const savePurchase = () => act("purchase", {
    supplierId: purchase.supplierId || null, invoiceNo: purchase.invoiceNo,
    expiryDates: (order.combinedItems || []).map((line) => ({ stockItemId: productIdOf(line), expiryDate: purchase.expiry[productIdOf(line)] || null })),
    supplierOverrides: (order.combinedItems || []).map((line) => ({ stockItemId: productIdOf(line), supplierId: purchase.overrides[productIdOf(line)] || null })),
  }, "Purchase details saved");

  const items = allItems(order);
  const isOpen = order.status === "open";
  const range = closingRange(order, now);
  const approvable = canApprove(order) && hasLiveItems(order);
  const placed = order.status === "ordered";
  const late = isLate(order, now);
  const stage = orderStage(order);

  const closeNow = () => run(() => api.patch(`${BASE}/${order._id}/status`, { status: "closed" }), "Order closed", {
    title: `Close ${orderName(order)} now?`,
    message: `It has ${kitchenCount(order)} ${kitchenCount(order) === 1 ? "kitchen" : "kitchens"} and ${items.length} ${items.length === 1 ? "item" : "items"}. No kitchen will be able to join it or change its items. This cannot be undone.`,
    confirmLabel: "Close now", confirmIcon: Lock,
  });

  const footer = (
    <>
      {canCancel(order) && (
        <Icon up variant="danger" className="po-footer__danger" icon={Ban} disabled={busy}
          tip={placed ? "Cancel the rest" : "Cancel order"}
          onClick={() => (placed
            ? askReason("status", { status: "cancelled" }, "Cancel the rest of this order?", "Cancel the rest", "Order cancelled", `What has already arrived stays in stock. These items will not be delivered and the kitchens are told:\n${owedText(order)}`)
            : askReason("status", { status: "cancelled" }, "Cancel this order?", "Cancel order", "Order cancelled"))} />
      )}
      <Icon up variant="ghost" icon={X} tip="Close" onClick={onClose} />
      {approvable && (allSharesApproved(order) ? (
        <Icon up icon={CheckCheck} tip="Close & finish approval" disabled={busy} onClick={() => act("approve", {}, "Order closed and approved", {
          title: "Close and finish approval?", message: "Every kitchen has been reviewed. No other kitchen can join or change this order after this.", confirmLabel: "Close & finish approval", confirmIcon: CheckCheck,
        })} />
      ) : (
        <Icon up icon={CheckCheck} tip="Approve all" disabled={busy} onClick={() => act("approve", {}, "Order approved", {
          title: "Approve the whole order?", message: "Every kitchen's items are approved and the order closes, so no kitchen can add or change anything.", confirmLabel: "Approve all", confirmIcon: CheckCheck,
        })} />
      ))}
      {canMarkOrdered(order) && (
        <Icon up icon={ShoppingCart} tip={purchase.supplierId ? "Mark as ordered" : "Choose a supplier first"} disabled={busy || !purchase.supplierId}
          onClick={() => act("status", { status: "ordered", supplierId: purchase.supplierId }, "Marked as ordered", {
            title: "Mark as ordered?", message: `Placed with ${suppliers.find((s) => s._id === purchase.supplierId)?.name || "the chosen supplier"}. Kitchens will see it as Ordered.`, confirmLabel: "Mark as ordered", confirmIcon: ShoppingCart,
          })} />
      )}
      {canDispatchAll(order) && (
        <Icon up icon={Truck} tip="Dispatch all" disabled={busy} onClick={() => act("dispatch", {}, "Everything dispatched", {
          title: "Dispatch everything that is left?", message: "Every kitchen's items that have not been sent yet are marked as on the way.", confirmLabel: "Dispatch all", confirmIcon: Truck,
        })} />
      )}
      {canComplete(order) && (
        <Icon up icon={CheckCircle2} tip="Mark complete" disabled={busy} onClick={() => act("complete", {}, "Order marked complete", {
          title: "Mark this order complete?", message: `What has arrived stays in stock. These items will not be delivered, and the kitchens are told:\n${owedText(order)}`, confirmLabel: "Mark complete", confirmIcon: CheckCircle2,
        })} />
      )}
    </>
  );

  return (
    <>
      <Modal wide closeButton="right" title={orderName(order)} onClose={() => !busy && onClose()} actions={footer}>
        <div className="po-dialog">
          <p className="po-dialog__meta">
            <Badge variant={STAGE_VARIANT[stage]}>{stage}</Badge>
            {order.emergency && <Badge variant="alert">Urgent</Badge>}
            {late && <Badge variant="alert">Late</Badge>}
            <span>{order.orderNo}</span>
            <span>{order.source === "admin" ? `${sourceLabel(order)}${order.createdBy?.name ? ` · ${order.createdBy.name}` : ""}` : `Started by ${order.createdByGodown?.name || "a kitchen"}`}</span>
            <span>Needed by {when(order.neededBy, order.emergency)}</span>
          </p>
          {order.status === "cancelled" && order.cancellationReason && <Banner variant="warn">Cancelled: {order.cancellationReason}</Banner>}
          {order.note && <p className="po-dialog__note">Order note: {order.note}</p>}

          {isOpen && (
            <section className="kg-row po-window" aria-label="Ordering window">
              <div>
                <span className="kg-label">Ordering window</span>
                <strong>Kitchens can join until {dayText(order.closesAt, true)}</strong>
                <small>{timeLeft(order.closesAt, now)}{superAdmin && !range ? " · needed within 2 days, so it can only be closed" : ""}</small>
              </div>
              <div className="po-actions">
                {superAdmin && range && <Icon variant="ghost" icon={Clock} tip="Change time" disabled={busy} onClick={() => setClosingTime(true)} />}
                <Icon variant="ghost" icon={Lock} tip="Close now" disabled={busy} onClick={closeNow} />
              </div>
            </section>
          )}

          {canSetPurchaseDetails(order) && (
            <section className="po-section" aria-label="Supplier and invoice">
              <h3>Supplier and invoice</h3>
              <div className="po-purchase">
                <Field label="Supplier" className="field--grow">
                  <Select value={purchase.supplierId} placeholder="Choose a supplier" onChange={(e) => setPurchase({ supplierId: e.target.value })}>
                    {order.status !== "ordered" && <option value="">Choose a supplier</option>}
                    {suppliers.map((supplier) => <option key={supplier._id} value={supplier._id}>{supplier.name}</option>)}
                    {order.supplier && !suppliers.some((s) => s._id === order.supplier._id) && <option value={order.supplier._id}>{order.supplier.name} (archived)</option>}
                  </Select>
                </Field>
                <Field label="Invoice number" className="field--grow">
                  <input type="text" value={purchase.invoiceNo} maxLength={60} placeholder="After payment" onChange={(e) => setPurchase({ invoiceNo: e.target.value })} />
                </Field>
                <Icon variant="ghost" icon={Save} tip="Save details" disabled={busy || !purchaseDirty} onClick={savePurchase} />
              </div>
              {/* On a phone each item becomes a labelled card instead of a too-wide row. */}
              <DataTable cards>
                <thead><tr><th scope="col">Item</th><th scope="col">Bought from</th><th scope="col">Expiry (bulk buys)</th></tr></thead>
                <tbody>
                  {(order.combinedItems || []).map((line) => {
                    const productId = productIdOf(line);
                    return (
                      <tr key={productId}>
                        <td>{line.stockItemId?.name || "Item"}</td>
                        <td>
                          <Select value={purchase.overrides[productId] || ""} placeholder="Same as order" onChange={(e) => setPurchase({ overrides: { ...purchase.overrides, [productId]: e.target.value } })}>
                            <option value="">Same as order</option>
                            {suppliers.map((supplier) => <option key={supplier._id} value={supplier._id}>{supplier.name}</option>)}
                          </Select>
                        </td>
                        <td><DateField value={purchase.expiry[productId] || ""} placeholder="Optional" onChange={(e) => setPurchase({ expiry: { ...purchase.expiry, [productId]: e.target.value } })} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
              <p className="po-hint">
                {order.supplier ? `Kitchens see ${order.supplier.name}, FSSAI licence ${order.supplier.fssaiLicence}` : "Kitchens see the supplier's name and FSSAI licence on the delivery"}{order.invoiceNo ? ` and invoice ${order.invoiceNo}.` : "."}
                {canMarkOrdered(order) && !purchase.supplierId && " Choose a supplier to mark it as ordered."}
              </p>
            </section>
          )}

          <section className="po-section" aria-label="Each kitchen">
            <h3>Each kitchen</h3>
            {order.contributions.map((share) => {
              const kitchenId = idOf(share.godownId);
              const kitchen = share.godownId?.name || "Kitchen";
              const shareStep = shareStage(order, share);
              const canEditItems = superAdmin && canApprove(order) && !share.approvedAt && !share.rejectedAt;
              return (
                <div key={share._id || kitchenId} className="kg-row po-share">
                  <div className="po-share__head">
                    <div>
                      <strong>{kitchen}</strong> <Badge variant={STAGE_VARIANT[shareStep]}>{shareStep}</Badge>
                      {share.adminChange && <small className="po-share__note">Changed by you · kitchen has not looked yet</small>}
                      {share.note && <small className="po-share__note">Note: {share.note}</small>}
                      {share.rejectedAt && <small className="po-share__note">Rest not approved: {share.rejectionReason}</small>}
                    </div>
                    <div className="po-actions">
                      {canEditItems && <Icon variant="ghost" icon={Edit3} tip="Change items" disabled={busy} onClick={() => setEditing(share)} />}
                      {canRejectShare(order, share) && (
                        <Icon variant="ghost" icon={Ban} tip="Reject kitchen" disabled={busy}
                          onClick={() => askReason("reject", { godownId: kitchenId }, `Reject ${kitchen}'s remaining items?`, "Reject", `${kitchen} rejected`)} />
                      )}
                      {approvable && !share.approvedAt && !share.rejectedAt && share.items.some((line) => !line.rejectedAt) && (
                        <Icon variant="ghost" icon={Check} tip="Approve kitchen" disabled={busy} onClick={() => act("approve", { godownId: kitchenId }, `${kitchen} approved`)} />
                      )}
                      {canDispatch(order, share) && (
                        <Icon icon={Truck} tip={dispatchActionLabel(shareStep)} disabled={busy} onClick={() => act("dispatch", { godownId: kitchenId }, `Dispatched to ${kitchen}`, {
                          title: `Dispatch to ${kitchen}?`, message: "Its items that have not been sent yet are marked as on the way; the kitchen confirms when they arrive.", confirmLabel: "Dispatch", confirmIcon: Truck,
                        })} />
                      )}
                    </div>
                  </div>
                  <ul className="po-lines">
                    {share.items.map((line) => {
                      const productId = productIdOf(line);
                      const name = line.stockItemId?.name || "Item";
                      // "base" names the loose line alone; without it the backend would act on the same product's pack lines too.
                      const pick = { godownId: kitchenId, items: [{ stockItemId: productId, packId: line.packId || "base" }] };
                      return (
                        <li key={`${productId}:${line.packId || "base"}`}>
                          <div className="po-line__what">
                            <span>{name}</span>
                            <small>{lineLabel(line)}{requestedLabel(line) ? ` · kitchen asked for ${requestedLabel(line)}` : ""}</small>
                            {line.rejectedAt && line.rejectionReason && <small>{line.rejectionReason}</small>}
                          </div>
                          <div className="po-actions">
                            {placed ? (
                              <>
                                <Badge variant={DELIVERY_VARIANT[lineDelivery(line, share)]}>{lineDelivery(line, share)}</Badge>
                                {canDispatchLine(order, line, share) && <Icon variant="ghost" size={16} icon={Truck} tip="Dispatch" disabled={busy} onClick={() => act("dispatch", pick, `${name} dispatched`)} />}
                              </>
                            ) : line.rejectedAt ? <Badge variant="neutral">Not approved</Badge> : approvable ? (
                              <>
                                {line.approvedAt && <Badge variant="success">Approved</Badge>}
                                {canAdjustLine(order, line) && (
                                  <Icon variant="ghost" size={16} icon={Pencil} tip="Change quantity" disabled={busy} onClick={() => {
                                    const editable = editableQuantity(line);
                                    setAdjusting({ godownId: kitchenId, stockItemId: productId, packId: line.packId || null, name, quantity: String(editable.value), unit: editable.unit });
                                  }} />
                                )}
                                {canRejectLine(order, line) && <Icon variant="ghost" size={16} icon={Ban} tip="Reject" disabled={busy} onClick={() => askReason("reject", pick, `Reject ${name}?`, "Reject", `${name} rejected`)} />}
                                {!line.approvedAt && <Icon variant="ghost" size={16} icon={Check} tip="Approve" disabled={busy} onClick={() => act("approve", pick, `${name} approved`)} />}
                              </>
                            ) : line.approvedAt ? <Badge variant="success">Approved</Badge> : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </section>

          <section className="po-section" aria-label="To buy">
            <h3>To buy (all kitchens)</h3>
            <ul className="kg-row po-lines po-total">
              {items.map((item) => (
                <li key={item.id}>
                  <span>{item.name}</span>
                  <span className="po-total__qty"><strong>{item.total}</strong>{item.parts.length > 0 && <small>({item.parts.join(" + ")})</small>}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="po-section" aria-label="History">
            <h3>History</h3>
            {!history ? <p role="status" className="po-hint">Loading order history…</p>
              : history.error ? <div role="alert" className="po-hint">{history.error} <Button size="sm" variant="ghost" onClick={() => { setHistory(null); setHistoryRetry((value) => value + 1); }}>Try again</Button></div>
              : history.events.length === 0 ? <p className="po-hint">No order history yet.</p> : (
                <ul className="po-history">
                  {[...history.events].reverse().map((event, index) => (
                    <li key={`${event.at}:${event.action}:${index}`}>
                      <small>{when(event.at, true)} · {eventActor(event)}</small>
                      <span>{eventText(event)}</span>
                    </li>
                  ))}
                </ul>
              )}
          </section>
        </div>
      </Modal>

      {rejecting && (
        <Modal title={rejecting.title} onClose={() => !busy && setRejecting(null)} actions={(
          <>
            <Icon up variant="ghost" icon={X} tip="Back" disabled={busy} onClick={() => setRejecting(null)} />
            <Icon up variant="danger" icon={Ban} tip={rejecting.confirmLabel} disabled={busy || !rejecting.note.trim()} onClick={sendRejection} />
          </>
        )}>
          {rejecting.detail && <p className="confirm-message" style={{ marginBottom: 12, whiteSpace: "pre-line" }}>{rejecting.detail}</p>}
          <Field label="Reason the kitchen will see">
            <textarea rows={3} value={rejecting.note} maxLength={500} onChange={(e) => setRejecting({ ...rejecting, note: e.target.value })} />
          </Field>
          <p className="confirm-message" style={{ marginTop: 10 }}>
            {rejecting.path === "status" ? "No kitchen can add to or change this order afterwards." : "This cannot be undone. The kitchen can ask for these items again on a new order."}
          </p>
        </Modal>
      )}
      {adjusting && (
        <Modal title={`Change ${adjusting.name} quantity`} onClose={() => !busy && setAdjusting(null)} actions={(
          <>
            <Icon up variant="ghost" icon={X} tip="Back" disabled={busy} onClick={() => setAdjusting(null)} />
            <Icon up icon={Check} tip="Change & approve" disabled={busy || !(Number(adjusting.quantity) > 0)} onClick={sendAdjustment} />
          </>
        )}>
          <Field label={`Quantity (${adjusting.unit || "base unit"})`}>
            <input type="number" min="0.001" step="any" value={adjusting.quantity} autoFocus onChange={(event) => setAdjusting({ ...adjusting, quantity: event.target.value })} />
          </Field>
          <p className="confirm-message" style={{ marginTop: 10 }}>The kitchen will see both its original request and the changed quantity. Changing it also approves this item.</p>
        </Modal>
      )}
      {editing && (
        <KitchenItemsEditor kitchenName={editing.godownId?.name || "Kitchen"} orderName={orderName(order)} share={editing} products={products} busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (next) => {
            const kitchen = editing.godownId?.name || "The kitchen";
            const ok = await run(() => api.put(`${BASE}/${order._id}/kitchens/${idOf(editing.godownId)}/items`, { items: next }), "Items changed. The kitchen will see what changed.", {
              title: "Save these changes?", message: `This changes the order straight away. ${kitchen} will get a notification showing what changed.`, confirmLabel: "Save changes", confirmIcon: Save,
            });
            if (ok) setEditing(null);
          }} />
      )}
      {closingTime && (
        <ClosingTimeDialog order={order} now={now} busy={busy} onClose={() => setClosingTime(false)}
          onSave={async (iso) => { if (await run(() => api.patch(`${BASE}/${order._id}/closing-time`, { closesAt: iso }), "Closing time changed")) setClosingTime(false); }} />
      )}
      {dialog}
    </>
  );
}
