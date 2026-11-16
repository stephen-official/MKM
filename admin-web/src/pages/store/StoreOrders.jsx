import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { api } from "../../api.js";
import { useToast } from "../../useToast.js";
import { actAs, getSelectedKitchen, useKitchenRefetch } from "../../kitchenScope.js";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import { useFeatureFlags } from "../../features/FeatureFlagsContext.js";
import { Badge, Card, EmptyState, ErrorState, LoadingState, Tabs } from "../../components/ui/index.jsx";
import TableExport from "../../components/TableExport.jsx";
import { ListToolbar } from "../../components/ListToolbar.jsx";
import { useListFilters } from "../../components/useListFilters.js";
import { applyMulti, buildChips, facetOptions } from "../../components/listFilters.js";
import { StepTracker } from "../planning/PlanningCard.jsx";
import { allItems, kitchenCount, orderTitle } from "../planning/planning.js";
import { lineDelivery, lineLabel, shareStage } from "../sharedOrders/sharedOrders.js";
import { canAddKitchens, canLeave, kitchenNamesOf, matchesSearch, ordersIn, orderProgress, viewCounts } from "./storeOrders.js";
import { arrivingLines } from "./receiving.js";
import { ReceiveDialog } from "./ReceiveDialog.jsx";
import { JoinOrderDialog } from "./JoinOrderDialog.jsx";
import "../InventorySetup.css";
import "../kitchens/kitchens.css";
import "../planning/planning.css";

const BASE = "/procurement/collaborative-purchase-orders";
const STAGE_VARIANT = { "Not approved": "neutral", "Needs approval": "warn", "Place order": "warn", "Needs to be dispatched": "warn", "Incomplete dispatch": "warn", Dispatched: "info", "Partly received": "info", "Problem to settle": "alert", Delivered: "success", Cancelled: "neutral" };
const EMPTY = {
  ongoing: ["No orders on the way", "Orders that are still being gathered, bought or delivered appear here."],
  delivered: ["Nothing delivered yet", "Orders that every kitchen has received appear here."],
  cancelled: ["Nothing cancelled", "Cancelled orders appear here."]
};

// One row per kitchen and item on each order, as the cards list them.
const exportRows = (orders, now) => orders.flatMap((order) => (order.contributions || []).flatMap((share) =>
  (share.items || []).map((line) => ({ order, share, line, caption: orderProgress(order, now).caption }))));
const EXPORT_COLUMNS = [
  { label: "Order", value: ({ order }) => orderTitle(order) },
  { label: "Started by", value: ({ order }) => order.createdByGodown?.name || "" },
  { label: "Progress", value: ({ caption }) => caption },
  { label: "Kitchen", value: ({ share }) => share.godownId?.name || "Kitchen" },
  { label: "Kitchen's stage", value: ({ order, share }) => shareStage(order, share) },
  { label: "Item", value: ({ line }) => line.stockItemId?.name || "Product" },
  { label: "Quantity", value: ({ line }) => lineLabel(line) }
];
// What each ticked filter reads from an order.
const ORDER_FACETS = { kitchen: kitchenNamesOf, by: (order) => order.createdByGodown?.name || "", urgent: (order) => (order.emergency ? "Urgent" : "") };
const VIEW_LABELS = { ongoing: "Ongoing", delivered: "Delivered", cancelled: "Cancelled" };

function OrderCard({ order, now, open, onToggle, onReceive, onJoin, onLeave }) {
  const bodyId = useId();
  const { step, caption } = orderProgress(order, now);
  const items = allItems(order);
  const kitchens = kitchenCount(order);
  return (
    <li className={`kg-glass pl-card${order.emergency ? " kg-glass--rose" : ""}${open ? " pl-card--open" : ""}`}>
      <button type="button" className="pl-card__head" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
        <span className="pl-card__top">
          <strong className="pl-card__title">{orderTitle(order)}</strong>
          {order.emergency && <span className="kg-pill kg-pill--expired">Urgent</span>}
        </span>
        <small className="pl-card__who">Started by {order.createdByGodown?.name || "a kitchen"}</small>
        {step === null ? <span className="kg-pill kg-pill--routine">{caption}</span> : <StepTracker step={step} caption={caption} />}
        <span className="pl-card__foot">
          <span>{items.length} {items.length === 1 ? "item" : "items"} · {kitchens} {kitchens === 1 ? "kitchen" : "kitchens"}</span>
          <ChevronDown size={20} className="pl-card__chevron" aria-hidden="true" />
        </span>
      </button>
      {open && (
        <div className="pl-card__body" id={bodyId}>
          {order.status === "cancelled" && order.cancellationReason && <p className="pl-share__note">Why it was cancelled: “{order.cancellationReason}”</p>}
          <section className="kp-section" aria-label="Each kitchen">
            <div className="kp-section__head">
              <h3>Each kitchen</h3>
              {onJoin && canAddKitchens(order) && <button type="button" className="kg-chip" onClick={() => onJoin(order)}>Add a kitchen</button>}
            </div>
            <ul className="pl-shares">
              {(order.contributions || []).map((share) => {
                const kitchenId = String(share.godownId?._id || share.godownId);
                const stage = shareStage(order, share);
                return (
                  <li key={share._id || kitchenId} className="kg-row pl-share">
                    <div className="pl-share__head">
                      <strong className="pl-share__name">{share.godownId?.name || "Kitchen"}</strong>
                      <Badge variant={STAGE_VARIANT[stage] || "neutral"}>{stage}</Badge>
                    </div>
                    {onLeave && canLeave(order, share) && (
                      <button type="button" className="kg-chip" onClick={() => onLeave(order, share)}>Take off this order</button>
                    )}
                    {onReceive && arrivingLines(order, share).length > 0 && (
                      <button type="button" className="kg-chip" onClick={() => onReceive(order, share)}>Receive delivery</button>
                    )}
                    <ul className="pl-lines">
                      {(share.items || []).map((line) => (
                        <li key={`${line.stockItemId?._id || line.stockItemId}:${line.packId || "base"}`}>
                          <span>{line.stockItemId?.name || "Product"}</span>
                          <span className="pl-lines__qty">{lineLabel(line)}{order.status === "ordered" ? ` · ${lineDelivery(line, share)}` : ""}</span>
                        </li>
                      ))}
                    </ul>
                    {share.note && <p className="pl-share__note">“{share.note}”</p>}
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="kp-section" aria-label="All items">
            <div className="kp-section__head"><h3>All items</h3></div>
            <ul className="kg-row pl-lines pl-total">
              {items.map((item) => (
                <li key={item.id}>
                  <span>{item.name}</span>
                  <span className="pl-total__qty">
                    <strong>{item.total}</strong>
                    {item.parts.length > 0 && <small>({item.parts.join(" + ")})</small>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </li>
  );
}

/* Store › Orders. The shared orders the chosen kitchen (or every kitchen) is part of, from gathering to delivered.
   The server narrows the list to the kitchen picked in the side menu. Read-only: approving, buying and dispatching
   stay in Purchasing; a super admin can receive a delivery for a kitchen. An order the picked kitchen joined still shows
   every kitchen on it. */
export const StoreOrders = () => {
  const { showToast } = useToast();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState("ongoing");
  const [open, setOpen] = useState(() => new Set());
  const [now, setNow] = useState(() => new Date());
  const [receiving, setReceiving] = useState(null); // { order, share }: the Receive popup lives here, not in the card (its glass would trap the popup)
  const [joining, setJoining] = useState(null); // the open order a kitchen is being added to
  const { isSuperAdmin } = useFeatureFlags();
  const { confirm, dialog } = useConfirm();
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    setLoadError("");
    try {
      const { data } = await api.get(BASE, { params: { limit: 100, view: "summary" } });
      if (mine !== latest.current) return;
      setOrders(data.items || []);
      setNow(new Date());
    } catch (error) {
      if (mine !== latest.current) return;
      const message = error?.response?.data?.message || "Could not load orders.";
      setLoadError(message);
      showToast(message, "error");
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);
  useKitchenRefetch(load);
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(timer); }, []);

  const counts = useMemo(() => viewCounts(orders, now), [orders, now]);
  const filters = useListFilters({ multi: ["kitchen", "by", "urgent"] });
  // The search narrows first; the ticked kitchens, starters and Urgent narrow further. The panel's options come from what is left.
  const inView = useMemo(() => ordersIn(orders, view, now), [orders, view, now]);
  const base = useMemo(() => inView.filter((order) => matchesSearch(order, filters.query, orderTitle(order), allItems(order).map((item) => item.name))), [inView, filters.query]);
  const list = useMemo(() => applyMulti(base, filters.multi, ORDER_FACETS), [base, filters.multi]);
  const groups = useMemo(() => [
    { key: "kitchen", legend: "Kitchen", chip: "", options: facetOptions(base, ORDER_FACETS.kitchen) },
    { key: "by", legend: "Started by", chip: "By", options: facetOptions(base, ORDER_FACETS.by) },
    { key: "urgent", legend: "Urgency", chip: "", options: facetOptions(base, ORDER_FACETS.urgent) },
  ], [base]);
  const chips = buildChips({ groups, multi: filters.multi });
  // The kitchen leaves the way it would from its own app (DELETE /:id/contributions/me), named with X-Act-As-Kitchen.
  const leave = async (order, share) => {
    const kitchenId = String(share.godownId?._id || share.godownId);
    const name = share.godownId?.name || "this kitchen";
    const ok = await confirm({ title: `Take ${name} off this order?`, message: `Its items on ${orderTitle(order)} are removed. ${name} can join again while the order is open.`, confirmLabel: "Take off" });
    if (!ok) return;
    try {
      await api.delete(`${BASE}/${order._id}/contributions/me`, actAs(kitchenId));
      showToast(`${name} taken off the order`, "success");
      load();
    } catch (error) {
      showToast(error?.response?.data?.message || "Could not take the kitchen off. Try again.", "error");
    }
  };

  const toggle = (id) => setOpen((previous) => { const next = new Set(previous); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15 }}>Orders</h3>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>Shared orders from gathering to delivery, for the kitchen chosen in the side menu.</p>
        </div>
      </div>
      <Tabs label="Order view" value={view} onChange={(next) => { setView(next); filters.resetMulti(); }} items={[
        { value: "ongoing", label: "Ongoing", count: counts.ongoing },
        { value: "delivered", label: "Delivered", count: counts.delivered },
        { value: "cancelled", label: "Cancelled", count: counts.cancelled }
      ]} />
      <div style={{ paddingTop: 12 }}>
        <ListToolbar
          search={{ value: filters.query, onChange: filters.setQuery, label: "Search orders", placeholder: "Search orders, kitchens or items" }}
          groups={groups} multi={filters.multi} onToggle={filters.toggle}
          chips={chips} onRemoveChip={filters.removeChip} activeCount={filters.activeCount} filtered={filters.filtered} onClearAll={filters.clearAll}
          shown={list.length} total={inView.length} loading={loading && !orders.length}>
          <TableExport name="Orders" columns={EXPORT_COLUMNS} rows={exportRows(list, now)} disabled={loading && !orders.length}
            filters={[{ label: "Show", value: VIEW_LABELS[view] }, ...chips.map((chip) => ({ label: "Filter", value: chip.label })), { label: "Search", value: filters.query.trim() }]} />
        </ListToolbar>
      </div>
      <div style={{ paddingTop: 16 }}>
        {loadError && !orders.length ? <ErrorState message={loadError} onRetry={load} />
          : loading && !orders.length ? <LoadingState label="Loading orders…" />
          : list.length === 0 ? <EmptyState title={filters.filtered ? "No orders match" : EMPTY[view][0]}>{filters.filtered ? "Try a different search or fewer filters." : EMPTY[view][1]}</EmptyState>
          : (
            <ul className="pl-cards" aria-label="Orders">
              {list.map((order) => <OrderCard key={order._id} order={order} now={now} open={open.has(order._id)} onToggle={() => toggle(order._id)} onReceive={isSuperAdmin ? (target, share) => setReceiving({ order: target, share }) : undefined} onJoin={isSuperAdmin ? setJoining : undefined} onLeave={isSuperAdmin ? leave : undefined} />)}
            </ul>
          )}
      </div>
      {dialog}
      {joining && <JoinOrderDialog order={joining} defaultKitchenId={getSelectedKitchen()} onClose={() => setJoining(null)} onDone={() => { setJoining(null); load(); }} />}
      {receiving && (
        <ReceiveDialog
          order={receiving.order}
          kitchen={{ _id: String(receiving.share.godownId?._id || receiving.share.godownId), name: receiving.share.godownId?.name || "the kitchen" }}
          lines={arrivingLines(receiving.order, receiving.share)}
          onClose={() => setReceiving(null)}
          onDone={() => { setReceiving(null); load(); }}
        />
      )}
    </Card>
  );
};
