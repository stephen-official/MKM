import { useEffect, useRef, useState } from "react";
import { ArrowRight, Ban, Check, CheckCheck, CheckCircle2, ChevronDown, ClipboardCheck, Clock, Edit3, Lock, Pencil, Plus, ShoppingCart, Truck, X } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { Badge, Banner, Button, Field, Modal, Select } from "../../components/ui/index.jsx";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import {
  allSharesApproved, canAdjustLine, canApprove, canCancel, canComplete, canDispatch, canDispatchAll, canDispatchLine, canMarkOrdered,
  canRejectLine, canRejectShare, canSetPurchaseDetails, dispatchActionLabel, editableQuantity, eventActor, eventText, hasLiveItems,
  lineDelivery, lineLabel, owedText, requestedLabel, shareStage, sourceLabel,
} from "../sharedOrders/sharedOrders.js";
import { allItems, closingRange, dayText, kitchenCount, timeLeft } from "../planning/planning.js";
import { KitchenItemsEditor } from "../planning/KitchenItemsEditor.jsx";
import { ClosingTimeDialog } from "../planning/ClosingTimeDialog.jsx";
import { NotifyStack } from "./NotifyStack.jsx";
import { WhatsAppComposer } from "./WhatsAppComposer.jsx";
import { addPendingUpdates, arrivalPlan, awaitsArrival, defaultDeliverBy, dropPendingUpdates, isBought, notifyWorthy, pendingUpdates, orderName, whatsappShareUrl, priceTotal as totalAt, purchasingTab, rupees, startingPrices, startingSuppliers } from "./purchasing.js";
import { PlanningKitchens } from "./PlanningKitchens.jsx";
import { SupplierSheets } from "./SupplierSheets.jsx";
import { ArrivalCheck } from "./ArrivalCheck.jsx";
import { DistributionKitchens } from "./DistributionKitchens.jsx";
import { WhatsAppIcon } from "../kitchens/WhatsAppIcon.jsx";
import { awaitingReceipt, receiveReminder } from "./whatsappMessages.js";
import { savedLanguage } from "../../whatsappLanguage.js";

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
export function OrderDialog({ order, now, superAdmin, products, lastUsed = {}, onChanged, onClose }) {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(null); // { events } | { error }
  const [historyRetry, setHistoryRetry] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false); // History is a drop-down, closed at first (Anand, 2026-11-20)
  // WhatsApp Notify (Anand, 2026-11-21): each status change worth telling is added to this order's Notify box, which keeps them
  // (on this computer) until they are sent or cleared. `notifyFrom` is how many history entries there were before an action; the new
  // worthy ones are added when the history comes back. The WhatsApp button opens the composer for this order.
  const notifyFrom = useRef(null);
  const [pending, setPending] = useState(() => pendingUpdates(order._id));
  const [composing, setComposing] = useState(false);
  const [suppliers, setSuppliers] = useState([]);
  const [rejecting, setRejecting] = useState(null); // { path, body, title, confirmLabel, success, detail, note }
  const [adjusting, setAdjusting] = useState(null); // a line whose quantity is being changed
  const [editing, setEditing] = useState(null); // the share whose items a super-admin is changing
  const [closingTime, setClosingTime] = useState(false);
  const [address, setAddress] = useState("");
  const [kitchens, setKitchens] = useState([]);
  const [adding, setAdding] = useState(null); // { godownId } while a super-admin adds items for a kitchen
  // Add items for any kitchen while the order waits for approval or is approved (Anand, 2026-11-20); approved at once.
  const canAddItems = superAdmin && ["closed", "approved"].includes(order.status);

  const productIdOf = (line) => idOf(line.stockItemId);
  // A supplier for each item (Anand, 2026-11-20): the one saved on it, else the order's own, else the one it was last bought from.
  // Invoice number and expiry dates are no longer set here (they come at a later step).
  // Only the boxes the admin changed are kept; every item on the order (including ones added later) starts from startingSuppliers.
  const [picked, setPicked] = useState({});
  // A remembered supplier that has since been archived is not offered.
  const chosen = Object.fromEntries(Object.entries({ ...startingSuppliers(order, lastUsed), ...picked })
    .filter(([productId]) => (order.combinedItems || []).some((line) => productIdOf(line) === productId))
    .map(([productId, supplierId]) => [productId, suppliers.some((s) => s._id === supplierId) ? supplierId : ""]));
  // Deliver by (Anand, 2026-11-20): the saved day, else the day before needed-by; the admin can change it.
  const savedDeliverBy = order.deliverByDate || defaultDeliverBy(order.neededBy);
  const [deliverPick, setDeliverPick] = useState(null);
  const deliverBy = deliverPick ?? savedDeliverBy;
  const allChosen = Object.keys(chosen).length > 0 && Object.values(chosen).every(Boolean);
  // Prices on a bought order (Anand, 2026-11-20): each row starts on the saved price, else the last one in Master data. Only the
  // super admin changes and approves them; approving updates Master data and opens sending (the order moves to Distribution).
  const pricing = isBought(order);
  const [priceEdits, setPriceEdits] = useState({});
  const prices = pricing ? { ...startingPrices(order, products), ...priceEdits } : {};
  const savedPrices = Object.fromEntries((order.prices || []).map((entry) => [idOf(entry.stockItemId), entry.price]));
  const priceRow = (productId) => ({ stockItemId: productId });
  // Distribution › Yet to receive (Anand, 2026-11-21): what arrived, typed per item; short items split between the kitchens.
  const receiving = awaitsArrival(order);
  const [arrivalEdits, setArrivalEdits] = useState({ received: {}, split: {} });
  const plan = receiving ? arrivalPlan(order, arrivalEdits) : null;
  // Distribution once what arrived is checked (Anand, 2026-11-21): each kitchen with send icons, then "Sent so far"; no supplier details.
  const distributing = purchasingTab(order) === "distribution" && !receiving;
  const allPriced = pricing && Object.keys(prices).length > 0 && Object.values(prices).every((value) => Number(value) > 0);

  useEffect(() => { api.get("/suppliers").then((res) => setSuppliers(res.data || [])).catch(() => setSuppliers([])); }, []);
  // The sheets ask for delivery to the office's delivery address (Settings › Office contact; 2026-11-21, it replaced the Central
  // Store's). Add items lists every active kitchen.
  useEffect(() => {
    api.get("/issues/office-contact").then(({ data }) => setAddress(data?.deliveryAddress || "")).catch(() => setAddress(""));
    api.get("/inventory/godowns")
      .then(({ data }) => setKitchens((data || []).filter((g) => g.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name)))))
      .catch(() => setKitchens([]));
  }, []);
  // The history is re-read whenever the order changes (each action reloads the list, which hands a fresh order here).
  useEffect(() => {
    let active = true;
    api.get(`${BASE}/${order._id}`)
      .then(({ data }) => {
        if (!active) return;
        const events = data.events || [];
        setHistory({ events });
        if (notifyFrom.current !== null) {
          const fresh = events.slice(notifyFrom.current).filter(notifyWorthy);
          notifyFrom.current = null;
          if (fresh.length) setPending(addPendingUpdates(order._id, fresh));
        }
      })
      .catch((error) => { if (active) setHistory({ error: errorMessage(error, "Could not load order history") }); });
    return () => { active = false; };
  }, [order, historyRetry]);

  /** Runs one action, optionally after a plain-words check, then reloads so every tab and count is current. */
  const run = async (request, success, question) => {
    if (busy) return false;
    if (question && !(await confirm(question))) return false;
    setBusy(true);
    let done = false;
    const before = history?.events?.length ?? null;
    try {
      await request();
      showToast(success, "success");
      done = true;
      if (before !== null) notifyFrom.current = before;
    } catch (error) {
      showToast(errorMessage(error, "That did not work. Reload and try again."), "error");
    } finally {
      setBusy(false);
      await onChanged();
    }
    return done;
  };
  const act = (path, body, success, question) => run(
    () => (path === "status" || path === "purchase" || path === "prices" ? api.patch(`${BASE}/${order._id}/${path}`, body) : api.post(`${BASE}/${order._id}/${path}`, body)),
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
  // Every item carries its own supplier from here on; an approved order drops the old one-supplier-for-all.
  /** A price typed into its box is saved when the box is left (blank clears it). */
  const savePrice = async (key) => {
    if (!superAdmin || !(key in priceEdits)) return;
    const value = priceEdits[key];
    if (String(value) === String(savedPrices[key] ?? "")) return;
    if (value !== "" && !(Number(value) > 0)) { showToast("Enter the price as an amount above 0.", "error"); return; }
    const ok = await act("prices", { prices: [{ ...priceRow(key), price: value === "" ? null : Number(value) }] }, "Price saved");
    if (ok) setPriceEdits((current) => { const next = { ...current }; delete next[key]; return next; });
  };
  /** Prices read from the Excel file (Import prices): filled in on the order at once, not approved. True when saved. */
  const importPrices = async (changes) => {
    const ok = await act("prices", { prices: changes.map((change) => ({ stockItemId: change.productId, price: change.price })) },
      `${changes.length} ${changes.length === 1 ? "price" : "prices"} filled in. Check them, then approve the prices.`);
    if (ok) setPriceEdits((current) => { const next = { ...current }; changes.forEach((change) => delete next[change.productId]); return next; });
    return ok;
  };
  const supplierOverrides = (from = chosen) => (order.combinedItems || []).map((line) => ({ stockItemId: productIdOf(line), supplierId: from[productIdOf(line)] || null }));
  // No Save button (Anand, 2026-11-20): choosing a supplier or a deliver-by day saves at once, with the other boxes as they show
  // (so remembered suppliers are saved too). If the server refuses, the box goes back to what it showed before.
  const autoSave = async ({ productId, supplierId, day } = {}) => {
    const nextChosen = productId ? { ...chosen, [productId]: supplierId } : chosen;
    const nextDay = day !== undefined ? day : deliverBy;
    if (productId) setPicked((current) => ({ ...current, [productId]: supplierId }));
    if (day !== undefined) setDeliverPick(day);
    const ok = await act("purchase", {
      ...(order.status === "approved" ? { supplierId: null } : {}), supplierOverrides: supplierOverrides(nextChosen), deliverByDate: nextDay || null,
    }, productId ? "Supplier saved" : "Deliver-by date saved");
    if (ok) return;
    if (productId) setPicked((current) => { const next = { ...current }; delete next[productId]; return next; });
    if (day !== undefined) setDeliverPick(null);
  };
  // A supplier typed in by name (Anand, 2026-11-20): created without a licence (added later in Master data › Suppliers),
  // then picked for the item, which saves it. True when done.
  const newSupplier = async (productId, supplierName) => {
    if (busy) return false;
    setBusy(true);
    let created = null;
    try {
      created = (await api.post("/suppliers", { name: supplierName })).data;
    } catch (error) {
      const taken = error?.response?.data?.code === "DUPLICATE_NAME";
      showToast(taken ? `${supplierName} is already a supplier (it may be archived). Choose it from the list, or bring it back under Master data › Suppliers.` : errorMessage(error, "Could not add the supplier. Try again."), "error");
    } finally {
      setBusy(false);
    }
    if (!created) return false;
    setSuppliers((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
    showToast(`${created.name} added as a supplier. Add its FSSAI licence under Master data › Suppliers.`, "success");
    await autoSave({ productId, supplierId: created._id });
    return true;
  };

  const items = allItems(order);
  const isOpen = order.status === "open";
  const range = closingRange(order, now);
  const approvable = canApprove(order) && hasLiveItems(order);
  const placed = order.status === "ordered";

  const closeNow = () => run(() => api.patch(`${BASE}/${order._id}/status`, { status: "closed" }), "Order closed", {
    title: `Close ${orderName(order)} now?`,
    message: `It has ${kitchenCount(order)} ${kitchenCount(order) === 1 ? "kitchen" : "kitchens"} and ${items.length} ${items.length === 1 ? "item" : "items"}. No kitchen will be able to join it or change its items. This cannot be undone.`,
    confirmLabel: "Close now", confirmIcon: Lock,
  });

  // Planning orders (Anand, 2026-11-20): only Reject (red) and Approve (green), centred; the cross at the top closes the popup.
  // Reject is the old Cancel order: it asks for a reason, and the order then shows under Distribution › Cancelled.
  const planningFooter = (
    <>
      {canCancel(order) && (
        <Icon up variant="ghost" className="plan-icon plan-icon--reject" icon={Ban} tip="Reject order" disabled={busy}
          onClick={() => askReason("status", { status: "cancelled" }, "Reject this order?", "Reject order", "Order rejected", "No kitchen gets these items. The order moves to Distribution › Cancelled, with your reason.")} />
      )}
      {approvable && (allSharesApproved(order) ? (
        <Icon up variant="ghost" className="plan-icon plan-icon--approve" icon={CheckCheck} tip="Close & finish approval" disabled={busy} onClick={() => act("approve", {}, "Order closed and approved", {
          title: "Close and finish approval?", message: "Every kitchen has been reviewed. No other kitchen can join or change this order after this.", confirmLabel: "Close & finish approval", confirmIcon: CheckCheck,
        })} />
      ) : (
        <Icon up variant="ghost" className="plan-icon plan-icon--approve" icon={CheckCheck} tip="Approve all" disabled={busy} onClick={() => act("approve", {}, "Order approved", {
          title: "Approve the whole order?", message: "Every kitchen's items are approved and the order closes, so no kitchen can add or change anything.", confirmLabel: "Approve all", confirmIcon: CheckCheck,
        })} />
      ))}
    </>
  );

  // Purchasing › To buy (Anand, 2026-11-20): Cancel (red) and Mark as purchased (green), centred, like Planning. Mark as bought
  // saves each item's supplier in the same step; it waits until every item has one.
  const supplierNames = [...new Set(Object.values(chosen).filter(Boolean))].map((id) => suppliers.find((s) => s._id === id)?.name).filter(Boolean);
  const buyingFooter = (
    <>
      {canCancel(order) && (
        <Icon up variant="ghost" className="plan-icon plan-icon--reject" icon={Ban} tip="Cancel order" disabled={busy}
          onClick={() => askReason("status", { status: "cancelled" }, "Cancel this order?", "Cancel order", "Order cancelled", "No kitchen gets these items. The order moves to Distribution › Cancelled, with your reason.")} />
      )}
      <Icon up variant="ghost" className="plan-icon plan-icon--approve" icon={ShoppingCart} tip={allChosen ? "Mark as purchased" : "Choose a supplier for every item first"} disabled={busy || !allChosen}
        onClick={() => act("status", { status: "ordered", supplierId: null, supplierOverrides: supplierOverrides(), deliverByDate: deliverBy || null }, "Marked as purchased", {
          title: "Mark as purchased?", message: `Bought from ${supplierNames.join(", ")}. Kitchens will see it as Ordered. Send each supplier its sheet if you have not yet.`, confirmLabel: "Mark as purchased", confirmIcon: ShoppingCart,
        })} />
    </>
  );

  // Purchasing › Bought (Anand, 2026-11-20): Cancel the rest (red, left) and Approve prices (green). Sending waits for approval.
  const priceTotal = pricing ? totalAt(order, prices) : 0;
  const pricingFooter = (
    <>
      {canCancel(order) && (
        <Icon up variant="danger" className="po-footer__danger" icon={Ban} disabled={busy} tip="Cancel the rest"
          onClick={() => askReason("status", { status: "cancelled" }, "Cancel the rest of this order?", "Cancel the rest", "Order cancelled", `What has already arrived stays in stock. These items will not be delivered and the kitchens are told:\n${owedText(order)}`)} />
      )}
      <Icon up variant="ghost" className="plan-icon plan-icon--approve" icon={CheckCheck} disabled={busy || !superAdmin || !allPriced}
        tip={!superAdmin ? "Only the super admin approves prices" : allPriced ? "Approve prices" : "Add a price for every item first"}
        onClick={() => run(async () => {
          await api.patch(`${BASE}/${order._id}/prices`, { prices: Object.entries(prices).map(([key, value]) => ({ ...priceRow(key), price: Number(value) })) });
          await api.post(`${BASE}/${order._id}/prices/approve`, {});
        }, "Prices approved. The order moved to Distribution to be sent.", {
          title: "Approve these prices?", message: `Total ${rupees(priceTotal) || "₹0"}. Each product's price in Master data becomes this price, and the order moves to Distribution to be sent to the kitchens.`,
          confirmLabel: "Approve prices", confirmIcon: CheckCheck,
        })} />
    </>
  );

  // Yet to receive: Cancel the rest (red, left), All received (everything as ordered) and Approve what arrived (as typed).
  const qtyText = (value) => Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });
  const shortText = plan ? plan.short.map((row) => `• ${row.item}: ${qtyText(row.received)} of ${qtyText(row.ordered)} ${row.unit} came${row.received > 0
    ? ` (${row.lines.map((line) => `${line.kitchen} ${qtyText(row.split[line.key])}`).join(", ")})` : ""}`).join("\n") : "";
  const sendArrival = (items, success, question) => run(() => api.post(`${BASE}/${order._id}/arrival`, { items }), success, question);
  /** One item on its own (Anand, 2026-11-21): ✓ in full saves at once; ✕ did not come and a typed amount ask first. */
  const approveArrival = async (row, how) => {
    const forget = () => setArrivalEdits((current) => ({ received: { ...current.received, [row.productId]: undefined }, split: { ...current.split, [row.productId]: undefined } }));
    if (how === "full") {
      if (await sendArrival([{ stockItemId: row.productId, receivedQtyBaseUnit: row.ordered }], `${row.item}: approved, arrived in full`)) forget();
      return;
    }
    if (how === "none") {
      const item = { stockItemId: row.productId, receivedQtyBaseUnit: 0, split: row.lines.map((line) => ({ godownId: line.godownId, packId: line.packId, qtyBaseUnit: 0 })) };
      if (await sendArrival([item], `${row.item}: marked as not come`, {
        title: `${row.item} did not come?`, message: `None of the ${qtyText(row.ordered)} ${row.unit} arrived. It is closed as not delivered for ${row.lines.map((line) => line.kitchen).join(", ")}, and each kitchen sees why.`,
        confirmLabel: "Did not come", confirmIcon: X, variant: "danger",
      })) forget();
      return;
    }
    const split = row.short ? `\n${row.lines.map((line) => `• ${line.kitchen}: ${qtyText(row.split[line.key])} of ${qtyText(line.asked)} ${row.unit}`).join("\n")}` : "";
    if (await sendArrival([plan.itemFor(row.productId)], `${row.item}: what came is saved`, {
      title: `Approve what came for ${row.item}?`,
      message: row.short ? `${qtyText(row.received)} of ${qtyText(row.ordered)} ${row.unit} came. Each kitchen gets:${split}\nWhat a kitchen does not get is closed as not delivered.` : `${qtyText(row.extra)} ${row.unit} extra came. Kitchens get what they asked for; the extra is not sent.`,
      confirmLabel: "Approve what came", confirmIcon: ClipboardCheck,
    })) forget();
  };
  const receivingFooter = plan && (
    <>
      {canCancel(order) && (
        <Icon up variant="danger" className="po-footer__danger" icon={Ban} disabled={busy} tip="Cancel the rest"
          onClick={() => askReason("status", { status: "cancelled" }, "Cancel the rest of this order?", "Cancel the rest", "Order cancelled", `These items will not be delivered and the kitchens are told:\n${owedText(order)}`)} />
      )}
      <Icon up variant="ghost" icon={X} tip="Close" onClick={onClose} />
      <Icon up variant="ghost" className="plan-icon plan-icon--approve" icon={CheckCheck} disabled={busy} tip="All received"
        onClick={() => sendArrival(plan.rows.filter((row) => !row.checked).map((row) => ({ stockItemId: row.productId, receivedQtyBaseUnit: row.ordered })), "Everything approved. The order is ready to send.", {
          title: "Everything else arrived?", message: "Every item not checked yet came as ordered. The order moves to To send, and each kitchen gets what it asked for.", confirmLabel: "All received", confirmIcon: CheckCheck,
        })} />
      {(plan.short.length > 0 || plan.rows.some((row) => !row.checked && row.extra > 0)) && (
        <Icon up variant="ghost" className="plan-icon plan-icon--approve" icon={ClipboardCheck} disabled={busy || !plan.valid}
          tip={plan.valid ? "Approve what arrived" : "Fix the amounts first"}
          onClick={() => sendArrival(plan.items, "What arrived is saved. The order is ready to send.", {
            title: "Approve what arrived?",
            message: plan.short.length
              ? `These came short and are split between the kitchens. Anything a kitchen does not get is closed as not delivered, and each kitchen sees why.\n${shortText}`
              : "Some items came with extra. Kitchens get what they asked for; the extra is not sent.",
            confirmLabel: "Approve what arrived", confirmIcon: ClipboardCheck,
          })} />
      )}
    </>
  );

  // Reminders open WhatsApp with the message ready, no number: the admin picks the kitchen's chat or group, like every Notify.
  const waitingKitchens = order.status === "cancelled" ? 0 : awaitingReceipt(order).length;
  const remind = (kitchenId) => {
    const text = receiveReminder(order, kitchenId, savedLanguage());
    if (text) window.open(whatsappShareUrl(text), "_blank", "noopener,noreferrer");
  };

  const footer = canApprove(order) ? planningFooter : canMarkOrdered(order) ? buyingFooter : pricing ? pricingFooter : receiving ? receivingFooter : (
    <>
      {canCancel(order) && (
        <Icon up variant="danger" className="po-footer__danger" icon={Ban} disabled={busy}
          tip={placed ? "Cancel the rest" : "Cancel order"}
          onClick={() => (placed
            ? askReason("status", { status: "cancelled" }, "Cancel the rest of this order?", "Cancel the rest", "Order cancelled", `What has already arrived stays in stock. These items will not be delivered and the kitchens are told:\n${owedText(order)}`)
            : askReason("status", { status: "cancelled" }, "Cancel this order?", "Cancel order", "Order cancelled"))} />
      )}
      <Icon up variant="ghost" icon={X} tip="Close" onClick={onClose} />
      {/* On the way: one WhatsApp reminder to every kitchen that has not tapped Receive items yet (Anand, 2026-11-24). */}
      {waitingKitchens > 0 && <Icon up variant="ghost" className="wa-open" icon={WhatsAppIcon} tip={waitingKitchens > 1 ? `Remind all ${waitingKitchens} kitchens to receive` : "Remind the kitchen to receive"} onClick={() => remind(null)} />}
      {approvable && (allSharesApproved(order) ? (
        <Icon up icon={CheckCheck} tip="Close & finish approval" disabled={busy} onClick={() => act("approve", {}, "Order closed and approved", {
          title: "Close and finish approval?", message: "Every kitchen has been reviewed. No other kitchen can join or change this order after this.", confirmLabel: "Close & finish approval", confirmIcon: CheckCheck,
        })} />
      ) : (
        <Icon up icon={CheckCheck} tip="Approve all" disabled={busy} onClick={() => act("approve", {}, "Order approved", {
          title: "Approve the whole order?", message: "Every kitchen's items are approved and the order closes, so no kitchen can add or change anything.", confirmLabel: "Approve all", confirmIcon: CheckCheck,
        })} />
      ))}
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
      {/* The heading is the dates (Anand, 2026-11-20): when it was ordered → when it is needed, no title, badges or order number.
          The needed-by date takes the card's date tile colour (red when late or urgent). */}
      {/* Change items happens inside this popup (Anand, 2026-11-20): the order's content is swapped for the editor, then back. */}
      {adding ? (
        <Modal wide title="Add items for a kitchen" onClose={() => !busy && setAdding(null)} dismissible={!busy}>
          <KitchenItemsEditor embedded adding kitchenName={kitchens.find((k) => k._id === adding.godownId)?.name || "Kitchen"} orderName={orderName(order)}
            share={{ items: [] }} products={products} busy={busy} canSave={Boolean(adding.godownId)} onClose={() => setAdding(null)}
            onSave={async (next) => {
              const kitchen = kitchens.find((k) => k._id === adding.godownId)?.name || "The kitchen";
              const onOrder = order.contributions.some((share) => idOf(share.godownId) === adding.godownId);
              const ok = await run(() => api.post(`${BASE}/${order._id}/kitchens/${adding.godownId}/items`, { items: next }), `Items added for ${kitchen}`, {
                title: `Add these items for ${kitchen}?`,
                message: `${onOrder ? `They are added to ${kitchen}'s items` : `${kitchen} joins this order`} and approved straight away. ${kitchen} will get a notification showing what you added.`,
                confirmLabel: "Add items", confirmIcon: Check,
              });
              if (ok) setAdding(null);
            }}>
            <Field label="Kitchen">
              <Select value={adding.godownId} placeholder="Choose a kitchen" aria-label="Kitchen" disabled={busy} onChange={(e) => setAdding({ godownId: e.target.value })}>
                <option value="">Choose a kitchen</option>
                {kitchens.map((kitchen) => (
                  <option key={kitchen._id} value={kitchen._id}>
                    {kitchen.name}{order.contributions.some((share) => idOf(share.godownId) === kitchen._id) ? " (on this order)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
          </KitchenItemsEditor>
        </Modal>
      ) : editing ? (
        // No cross at the top right while changing items (Anand, 2026-11-20): ✕ Cancel at the bottom goes back to the order.
        <Modal wide title={`Change items · ${editing.godownId?.name || "Kitchen"}`} onClose={() => !busy && setEditing(null)} dismissible={!busy}>
          <KitchenItemsEditor embedded toBuy={order.status === "approved"} kitchenName={editing.godownId?.name || "Kitchen"} orderName={orderName(order)} share={editing} products={products} busy={busy}
            onClose={() => setEditing(null)}
            onSave={async (next) => {
              const kitchen = editing.godownId?.name || "The kitchen";
              const ok = await run(() => api.put(`${BASE}/${order._id}/kitchens/${idOf(editing.godownId)}/items`, { items: next }), "Items changed. The kitchen will see what changed.", {
                title: "Save these changes?", message: `This changes the order straight away. ${kitchen} will get a notification showing what changed.`, confirmLabel: "Save changes", confirmIcon: Check,
              });
              if (ok) setEditing(null);
            }} />
        </Modal>
      ) : (
      <Modal wide /* no cross at the top on Distribution (Anand, 2026-11-21): its footers have ✕ Close */
        closeButton={purchasingTab(order) === "distribution" ? false : "right"} onClose={() => !busy && onClose()} actions={footer} title={(
        <span className="po-dialog__dates">
          <span className="po-dialog__ordered">Ordered {when(order.createdAt)}</span>
          <ArrowRight size={16} aria-label="to" />
          <span className="po-dialog__needed po-dialog__needed--red">Needed by {when(order.neededBy, order.emergency)}</span>
        </span>
      )}>
        <div className="po-dialog">
          {pending.length > 0 && (
            <NotifyStack order={order} pending={pending}
              onNotify={(key) => setComposing({ ticked: [key] })}
              onCancel={(keys) => setPending(dropPendingUpdates(order._id, keys))} />
          )}
          <div className="po-dialog__meta-row">
            <p className="po-dialog__meta">{order.source === "admin" ? `${sourceLabel(order)}${order.createdBy?.name ? ` · ${order.createdBy.name}` : ""}` : `Started by ${order.createdByGodown?.name || "a kitchen"}`}</p>
          </div>
          {/* From a Notify card: the popup prefilled with that update; sending it removes the card (Anand, 2026-11-23). */}
          {composing && <WhatsAppComposer orders={[order]} initialOrderId={order._id} initialTicked={composing.ticked}
            onSent={(keys) => setPending(dropPendingUpdates(order._id, keys))} onClose={() => setComposing(false)} />}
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

          {receiving && (
            <ArrivalCheck plan={plan} busy={busy} onApprove={approveArrival}
              onReceived={(productId, text) => setArrivalEdits((current) => ({ received: { ...current.received, [productId]: text }, split: { ...current.split, [productId]: undefined } }))}
              onSplit={(productId, key, text) => setArrivalEdits((current) => ({ ...current, split: { ...current.split, [productId]: { ...(current.split[productId] || {}), [key]: text } } }))} />
          )}
          {canSetPurchaseDetails(order) && !receiving && !distributing && (
            <SupplierSheets order={order} name={orderName(order)} items={items} chosen={chosen} suppliers={suppliers} address={address} busy={busy}
              deliverBy={deliverBy} onDeliverBy={(day) => autoSave({ day })}
              pricing={pricing} prices={prices} priceTotal={priceTotal} canPrice={superAdmin} onPriceChange={(key, value) => setPriceEdits((current) => ({ ...current, [key]: value }))} onPriceCommit={savePrice} onImportPrices={importPrices} onChoose={(productId, supplierId) => autoSave({ productId, supplierId })} onNewSupplier={newSupplier} />
          )}

          {/* Planning orders (open or waiting for approval): one table row per kitchen (Anand, 2026-11-20). Placed orders keep the
              per-item boxes below, which carry dispatch and delivery for each item. */}
          {canApprove(order) ? (
            <PlanningKitchens order={order} superAdmin={superAdmin} busy={busy} approvable={approvable}
              onEdit={(share) => setEditing(share)}
              onReject={(_share, kitchenId, kitchen) => askReason("reject", { godownId: kitchenId }, `Reject ${kitchen}'s remaining items?`, "Reject", `${kitchen} rejected`)}
              onApprove={(kitchenId, kitchen) => act("approve", { godownId: kitchenId }, `${kitchen} approved`)}
              onAdd={canAddItems ? () => setAdding({ godownId: "" }) : undefined} />
          ) : distributing ? (
            <DistributionKitchens order={order} busy={busy}
              onRemind={(share) => remind(idOf(share.godownId))}
              onSendLine={(share, line) => {
                const name = line.stockItemId?.name || "Item";
                act("dispatch", { godownId: idOf(share.godownId), items: [{ stockItemId: idOf(line.stockItemId), packId: line.packId || "base" }] }, `${name} sent to ${share.godownId?.name || "the kitchen"}`);
              }}
              onSendKitchen={(share) => {
                const kitchen = share.godownId?.name || "the kitchen";
                act("dispatch", { godownId: idOf(share.godownId) }, `Sent to ${kitchen}`, {
                  title: `Send everything left to ${kitchen}?`, message: "Its items that have not been sent yet are marked as on the way; the kitchen confirms when they arrive.", confirmLabel: "Send", confirmIcon: Truck,
                });
              }} />
          ) : (
            <section className="po-section" aria-label="Each kitchen">
              <div className="po-suppliers__head">
                <h3>Each kitchen</h3>
                {canAddItems && <Icon variant="ghost" className="plan-icon plan-icon--edit" icon={Plus} tip="Add items for a kitchen" disabled={busy} onClick={() => setAdding({ godownId: "" })} />}
              </div>
              {order.contributions.map((share) => {
                const kitchenId = idOf(share.godownId);
                const kitchen = share.godownId?.name || "Kitchen";
                const shareStep = shareStage(order, share);
                const canEditItems = superAdmin && !share.rejectedAt && (canApprove(order) ? !share.approvedAt : order.status === "approved");
                // To buy (Anand, 2026-11-24): the super admin takes a whole kitchen off the order, never the last one left.
                const liveKitchens = order.contributions.filter((other) => !other.rejectedAt && other.items.some((line) => !line.rejectedAt)).length;
                const canRemoveKitchen = superAdmin && order.status === "approved" && !share.rejectedAt && share.items.some((line) => !line.rejectedAt);
                return (
                  <div key={share._id || kitchenId} className="kg-row po-share">
                    <div className="po-share__head">
                      <div>
                        <strong>{kitchen}</strong>
                        {/* No stage badge ("Place order", "Needs to be dispatched") on Planning or Purchasing (Anand, 2026-11-20). */}
                        {purchasingTab(order) === "distribution" && <> <Badge variant={STAGE_VARIANT[shareStep]}>{shareStep}</Badge></>}
                        {share.adminChange && <small className="po-share__note">Changed by you · kitchen has not looked yet</small>}
                        {share.note && <small className="po-share__note">Note: {share.note}</small>}
                        {share.rejectedAt && <small className="po-share__note">{share.approvedAt ? "Removed from the order" : "Rest not approved"}: {share.rejectionReason}</small>}
                      </div>
                      <div className="po-actions">
                        {canEditItems && <Icon variant="ghost" icon={Edit3} tip="Change items" disabled={busy} onClick={() => setEditing(share)} />}
                        {canRemoveKitchen && (
                          <Icon variant="ghost" icon={Ban} disabled={busy || liveKitchens < 2}
                            tip={liveKitchens < 2 ? "The only kitchen left: cancel the order instead" : "Remove kitchen"}
                            onClick={() => askReason("reject", { godownId: kitchenId }, `Remove ${kitchen} from this order?`, "Remove", `${kitchen} removed from the order`,
                              `${kitchen} will not get any of these items. It sees the reason you give.`)} />
                        )}
                        {canRejectShare(order, share) && (
                          <Icon variant="ghost" icon={Ban} tip="Reject kitchen" disabled={busy}
                            onClick={() => askReason("reject", { godownId: kitchenId }, `Reject ${kitchen}'s remaining items?`, "Reject", `${kitchen} rejected`)} />
                        )}
                        {approvable && !share.approvedAt && !share.rejectedAt && share.items.some((line) => !line.rejectedAt) && (
                          <Icon variant="ghost" icon={Check} tip="Approve kitchen" disabled={busy} onClick={() => act("approve", { godownId: kitchenId }, `${kitchen} approved`)} />
                        )}
                        {canDispatch(order, share) && !pricing && !receiving && (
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
                                  {canDispatchLine(order, line, share) && !pricing && !receiving && <Icon variant="ghost" size={16} icon={Truck} tip="Dispatch" disabled={busy} onClick={() => act("dispatch", pick, `${name} dispatched`)} />}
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
          )}

          {!canSetPurchaseDetails(order) && !distributing && <section className="po-section" aria-label="To buy">
            <h3>To buy (all kitchens)</h3>
            <ul className="kg-row po-lines po-total">
              {items.map((item) => (
                <li key={item.id}>
                  <span>{item.name}</span>
                  <span className="po-total__qty"><strong>{item.total}</strong>{item.parts.length > 0 && <small>({item.parts.join(" + ")})</small>}</span>
                </li>
              ))}
            </ul>
          </section>}

          <section className="po-section" aria-label="History">
            {/* The word, underlined, with a chevron that turns when open (Anand, 2026-11-20). */}
            <button type="button" className="po-history-toggle products-status__tab--hint" aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}
              data-hint="Everything that happened to this order, newest first: who started it, joined, changed items, approved, bought and sent it, and when."
              aria-description="Everything that happened to this order, newest first.">
              History
              <ChevronDown size={16} aria-hidden="true" className={`po-history-toggle__chevron${historyOpen ? " po-history-toggle__chevron--open" : ""}`} />
            </button>
            {!historyOpen ? null : !history ? <p role="status" className="po-hint">Loading order history…</p>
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
      )}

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
      {closingTime && (
        <ClosingTimeDialog order={order} now={now} busy={busy} onClose={() => setClosingTime(false)}
          onSave={async (iso) => { if (await run(() => api.patch(`${BASE}/${order._id}/closing-time`, { closesAt: iso }), "Closing time changed")) setClosingTime(false); }} />
      )}
      {dialog}
    </>
  );
}
