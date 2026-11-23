import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, Loader2, Plus, Search, X } from "lucide-react";
import { api } from "../../api.js";
import { useKitchenRefetch } from "../../kitchenScope.js";
import { useToast } from "../../useToast.js";
import { Button, EmptyState, ErrorState, PageHeader } from "../../components/ui/index.jsx";
import { useConfirm } from "../../components/ui/useConfirm.jsx";
import { FilterButton, StatusWords } from "../../components/StatusWords.jsx";
import TableExport from "../../components/TableExport.jsx";
import { kitchenNamesOf, matchesSearch } from "../store/storeOrders.js";
import { lineLabel } from "../sharedOrders/sharedOrders.js";
import { allItems, dayText, timeLeft } from "../planning/planning.js";
import { NewOrderDialog } from "../planning/NewOrderDialog.jsx";
import { RaiseOrderDialog } from "../sharedOrders/RaiseOrderDialog.jsx";
import { OrderDialog } from "./OrderDialog.jsx";
import { WhatsAppComposer } from "./WhatsAppComposer.jsx";
import { WhatsAppIcon } from "../kitchens/WhatsAppIcon.jsx";
import { ACTIONS_CHANGED, DEFAULT_WORD, PURCHASING_WORDS, isLate, kitchenLines, lastSupplierByProduct, orderedTile, orderName, ordersUnder, planningAction, planningOrder, purchasingWord, tabOrders, wordCounts } from "./purchasing.js";
import "../InventorySetup.css";
import "../products/products.css";
// The item rows of Change items and New order (planning/ItemRows.jsx) are styled in planning.css, their round − / + / bin in
// kitchens.css. Before 2026-11-20 only the Store pages loaded them, so on a fresh Purchasing load those popups came out unstyled.
import "../kitchens/kitchens.css";
import "../planning/planning.css";
import "./purchasing.css";

const BASE = "/procurement/collaborative-purchase-orders";
const errorMessage = (error, fallback) => error?.response?.data?.message || fallback;
const HEADINGS = {
  planning: { title: "Planning", subtitle: "Kitchen orders still being gathered, and the ones waiting for your approval. Tap an order to open it." },
  orders: { title: "Purchasing", subtitle: "Approved orders to buy. Tap an order, choose a supplier for each item, send each supplier its sheet, and mark it as purchased." },
  distribution: { title: "Distribution", subtitle: "Bought orders: send each kitchen its items, settle problems, and see what was delivered or cancelled." },
};
const time = (value) => (value ? new Date(value).getTime() : Number.NaN);
// Work waiting: soonest needed first (no date last). Finished (delivered, cancelled): most recently changed first.
const byUrgency = (a, b) => {
  const [x, y] = [time(a.neededBy), time(b.neededBy)];
  return Number.isNaN(x) || Number.isNaN(y) ? Number.isNaN(x) - Number.isNaN(y) : x - y;
};
const byRecent = (a, b) => time(b.updatedAt) - time(a.updatedAt) || 0;
const kitchenIdsOf = (order) => (order.contributions || []).map((share) => String(share.godownId?._id || share.godownId));

/** What a card says under the kitchens: the one fact that matters at this step. */
const cardFact = (order, word, now) => {
  if (word === "open") return `Open to join · ${timeLeft(order.closesAt, now)}`;
  if (word === "closed") return "Ordering closed · waiting for your approval";
  if (word === "toReceive") return "Check what arrived from the suppliers";
  if (word === "problem") return "A kitchen raised a problem with its delivery";
  if (word === "cancelled") return order.cancellationReason ? `Cancelled: ${order.cancellationReason}` : "Cancelled";
  return order.supplier ? `From ${order.supplier.name}${order.invoiceNo ? ` · invoice ${order.invoiceNo}` : ""}` : "";
};

/**
 * Purchasing › Planning, Orders or Distribution (Anand, 2026-11-18): the Product requests look. Coloured status words with
 * counts and a Filters popup by kitchen in the heading (both kept in the address), round icon buttons with hover words,
 * a search box and a grid of cards; tapping a card opens the order with everything that can be done to it.
 */
export function PurchasingPage({ tab, superAdmin = false }) {
  const { showToast } = useToast();
  const { confirm, dialog } = useConfirm();
  const [params, setParams] = useSearchParams();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState(null);
  const [starting, setStarting] = useState(false); // Planning's New order popup
  const [composing, setComposing] = useState(false); // WhatsApp update popup (Anand, 2026-11-21): any order, past ones too, from any tab
  const [raising, setRaising] = useState(false); // Orders' Raise order popup
  const [busy, setBusy] = useState(false);
  const [products, setProducts] = useState([]); // for New order, a super-admin changing a kitchen's items, and Add items
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    try {
      const { data } = await api.get(BASE, { params: { limit: 100, view: "summary" } });
      if (requestId !== requestRef.current) return;
      setOrders(data.items || []);
      window.dispatchEvent(new Event(ACTIONS_CHANGED)); // the tab dots follow every change made here
      setLoadError("");
    } catch (error) {
      if (requestId === requestRef.current) setLoadError(errorMessage(error, "Could not load the orders."));
    } finally {
      if (requestId === requestRef.current) { setLoading(false); setNow(new Date()); }
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useKitchenRefetch(load);
  // "Closes in …" counts down; an order whose time runs out moves to Needs approval on the next load.
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    // Planning (New order, Change items) and Purchasing (Add items for a kitchen on a To buy order) both search products.
    if (tab !== "planning" && tab !== "orders") return;
    api.get("/inventory/stock-items")
      .then((res) => setProducts((res.data || []).filter((p) => !p.archived).map((p) => ({ ...p, stockGroup: p.stockGroupId?.name || "" }))))
      .catch(() => setProducts([]));
  }, [tab]);

  // The status word and the ticked kitchens live in the address (?show=, ?kitchens=), like Product requests.
  const words = PURCHASING_WORDS[tab];
  const word = words.some((entry) => entry.value === params.get("show")) ? params.get("show") : DEFAULT_WORD[tab];
  const setWord = (next) => setParams((previous) => {
    const updated = new URLSearchParams(previous);
    if (next === DEFAULT_WORD[tab]) updated.delete("show"); else updated.set("show", next);
    return updated;
  }, { replace: true });
  const inTab = useMemo(() => tabOrders(orders, tab), [orders, tab]);
  const kitchenBoxes = useMemo(() => {
    const names = new Map();
    inTab.forEach((order) => (order.contributions || []).forEach((share) => names.set(String(share.godownId?._id || share.godownId), share.godownId?.name || "Kitchen")));
    return [...names].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [inTab]);
  const allKitchenIds = kitchenBoxes.map((box) => box.value);
  const kitchensParam = params.get("kitchens");
  const tickedKitchens = kitchensParam === null ? allKitchenIds : kitchensParam === "none" ? [] : kitchensParam.split(",").filter((id) => allKitchenIds.includes(id));
  const setTickedKitchens = (next) => setParams((previous) => {
    const updated = new URLSearchParams(previous);
    if (allKitchenIds.every((id) => next.includes(id))) updated.delete("kitchens");
    else updated.set("kitchens", next.length ? next.join(",") : "none");
    return updated;
  }, { replace: true });
  const kitchenShown = (order) => kitchensParam === null || kitchenIdsOf(order).some((id) => tickedKitchens.includes(id));

  const counts = useMemo(() => wordCounts(orders, tab, now), [orders, tab, now]);
  const underWord = useMemo(() => ordersUnder(orders, tab, word, now), [orders, tab, word, now]);
  const kitchenCounts = {};
  underWord.forEach((order) => kitchenIdsOf(order).forEach((id) => { kitchenCounts[id] = (kitchenCounts[id] || 0) + 1; }));
  const list = underWord
    .filter((order) => kitchenShown(order) && matchesSearch(order, search, orderName(order), allItems(order).map((item) => item.name)))
    .sort(tab === "planning" || tab === "orders" ? planningOrder(now) : ["delivered", "cancelled"].includes(word) ? byRecent : byUrgency);
  const openOrder = orders.find((order) => order._id === openId) || null;

  const startOrder = async (body, kitchenName) => {
    if (busy) return false;
    const ok = await confirm({
      title: "Start this order?",
      message: `${kitchenName} will see it in its Orders straight away, and other kitchens can add their items until it closes.`,
      confirmLabel: "Start order", confirmIcon: Check, // a tick, like the popup's own Start order (Anand, 2026-11-21)
    });
    if (!ok) return false;
    setBusy(true);
    try {
      await api.post(BASE, body);
      showToast(`Order started for ${kitchenName}`, "success");
      setStarting(false);
      return true;
    } catch (error) {
      showToast(errorMessage(error, "Could not start the order. Try again."), "error");
      return false;
    } finally {
      setBusy(false);
      await load();
    }
  };

  const wordOf = Object.fromEntries(words.map((entry) => [entry.value, entry]));
  const exportColumns = [
    { label: "Order", value: ({ order }) => orderName(order) },
    { label: "Step", value: ({ order }) => wordOf[purchasingWord(order, now)]?.label || "" },
    { label: "Needed by", value: ({ order }) => dayText(order.neededBy) },
    { label: "Urgent", value: ({ order }) => (order.emergency ? "Yes" : "") },
    { label: "Kitchen", value: ({ share }) => share.godownId?.name || "Kitchen" },
    { label: "Item", value: ({ line }) => line.stockItemId?.name || "Product" },
    { label: "Quantity", value: ({ line }) => lineLabel(line) },
  ];
  const exportRows = list.flatMap((order) => (order.contributions || []).flatMap((share) => (share.items || []).map((line) => ({ order, share, line }))));
  const heading = HEADINGS[tab];

  let body;
  if (loading && orders.length === 0) body = <div className="kg-glass products-loading" role="status"><Loader2 size={18} className="animate-spin" aria-hidden="true" /> Loading orders…</div>;
  else if (loadError && orders.length === 0) body = <ErrorState message={loadError} onRetry={load} />;
  else if (list.length === 0) {
    const searching = search.trim() || kitchensParam !== null;
    body = (
      <EmptyState className="kg-glass products-empty" title={searching ? "No orders match" : `Nothing under ${wordOf[word]?.label || "this"}`}>
        {searching ? "Try a different search or tick more kitchens." : tab === "planning" ? "When a kitchen starts an order, it shows up here until it is approved." : tab === "orders" ? "Orders appear here once they are approved." : "Orders appear here once they are marked as purchased."}
      </EmptyState>
    );
  } else {
    body = (
      <ul className="po-cards" aria-label={`${heading.title} orders`}>
        {list.map((order) => {
          const orderWord = wordOf[purchasingWord(order, now)];
          const open = () => setOpenId(order._id);
          const onKey = (event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); open(); } };
          if (tab === "planning" || tab === "orders") {
            // Planning and Purchasing card (Anand, 2026-11-20): a tile with the day the order was started, the kitchens with their
            // item counts, and what to do.
            const tile = orderedTile(order, now);
            const kitchens = kitchenLines(order);
            const action = planningAction(order, now);
            return (
              <li key={order._id} className={`kg-glass kg-lift po-card plan-card${action.act ? " plan-card--act" : ""}`} role="button" tabIndex={0} aria-label={`Open ${orderName(order)}`} onClick={open} onKeyDown={onKey}>
                <div className="plan-card__main">
                  <div className={`plan-tile plan-tile--${tile.tone}`} aria-label={`Ordered ${dayText(order.createdAt)}, ${tile.note}`}>
                    <span className="plan-tile__month" aria-hidden="true">{tile.month}</span>
                    <strong className="plan-tile__day" aria-hidden="true">{tile.day}</strong>
                    <span className="plan-tile__weekday" aria-hidden="true">{tile.weekday}</span>
                    <span className="plan-tile__note" aria-hidden="true">{tile.note}</span>
                  </div>
                  <div className="plan-card__body">
                    <p className="po-card__top">
                      <span className={`po-card__word products-status__tab--${orderWord?.tone || "blue"}`}>{orderWord?.label}</span>
                      {order.emergency && <span className="po-card__word products-status__tab--red">Urgent</span>}
                    </p>
                    <strong>{orderName(order)}</strong>
                    {kitchens.shown.length ? (
                      <ul className="plan-kitchens" aria-label="Kitchens on this order">
                        {kitchens.shown.map((kitchen) => <li key={kitchen.name}><span>{kitchen.name}</span><span>{kitchen.items} {kitchen.items === 1 ? "item" : "items"}</span></li>)}
                        {kitchens.more > 0 && <li className="plan-kitchens__more">+ {kitchens.more} more {kitchens.more === 1 ? "kitchen" : "kitchens"}</li>}
                      </ul>
                    ) : <p>No kitchen has added items yet</p>}
                  </div>
                </div>
                <p className={`plan-card__action plan-card__action--${action.act ? "act" : "wait"}`}>
                  {action.text}
                </p>
              </li>
            );
          }
          const kitchens = kitchenNamesOf(order);
          const items = allItems(order);
          // Item names tell apart orders with the same needed-by day and kitchens.
          const itemText = items.length > 3 ? `${items.slice(0, 3).map((item) => item.name).join(", ")} +${items.length - 3} more` : items.map((item) => item.name).join(", ");
          return (
            <li key={order._id} className={`kg-glass po-card po-card--${orderWord?.tone || "blue"}`} role="button" tabIndex={0} aria-label={`Open ${orderName(order)}`}
              onClick={() => setOpenId(order._id)}
              onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); setOpenId(order._id); } }}>
              <p className="po-card__top">
                <span className={`po-card__word products-status__tab--${orderWord?.tone || "blue"}`}>{orderWord?.label}</span>
                {order.emergency && <span className="kg-pill kg-pill--expired">Urgent</span>}
                {isLate(order, now) && <span className="kg-pill kg-pill--expired">Late</span>}
              </p>
              <strong>{orderName(order)}</strong>
              <p>{kitchens.join(", ") || "No kitchen"}</p>
              <p>{itemText || "No items"}</p>
              <p>Needed by {dayText(order.neededBy, order.emergency)}</p>
              {cardFact(order, purchasingWord(order, now), now) && <p className="po-card__fact">{cardFact(order, purchasingWord(order, now), now)}</p>}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="products-shell">
      <PageHeader title={heading.title} subtitle={heading.subtitle}
        actions={(
          <>
            <TableExport iconOnly name={`Purchasing ${heading.title}`} columns={exportColumns} rows={exportRows} disabled={exportRows.length === 0}
              filters={[{ label: "Show", value: wordOf[word]?.label || "" }, { label: "Kitchens", value: kitchensParam === null ? "" : kitchenBoxes.filter((box) => tickedKitchens.includes(box.value)).map((box) => box.label).join(", ") || "none" }, { label: "Search", value: search.trim() }]} />
            <Button variant="ghost" className="icon-tip wa-open" aria-label="WhatsApp update" data-tip="WhatsApp update" disabled={orders.length === 0} onClick={() => setComposing(true)}>
              <WhatsAppIcon size={20} />
            </Button>
            {tab === "planning" && <Button className="icon-tip" aria-label="New order" data-tip="New order" onClick={() => setStarting(true)}><Plus size={20} aria-hidden="true" /></Button>}
            {tab === "orders" && <Button className="icon-tip" aria-label="Raise an order for a kitchen" data-tip="Raise an order for a kitchen" onClick={() => setRaising(true)}><Plus size={20} aria-hidden="true" /></Button>}
          </>
        )}>
        <StatusWords label="Show orders" tabs={words.map((entry) => ({ ...entry, count: loading && orders.length === 0 ? undefined : counts[entry.value] }))} value={word} onChange={setWord}>
          {kitchenBoxes.length > 0 && (
            <FilterButton boxes={kitchenBoxes} resetTo={allKitchenIds} heading="Show orders from" ticked={tickedKitchens} counts={kitchenCounts}
              custom={kitchensParam !== null} onChange={setTickedKitchens} />
          )}
        </StatusWords>
      </PageHeader>

      <div className="products-page">
        <label className="ks-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Search orders" placeholder="Order, kitchen or item" value={search} onChange={(e) => setSearch(e.target.value)} />
          {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={16} aria-hidden="true" /></button>}
        </label>
        <p className="products-results" aria-live="polite"><strong>{list.length}</strong> {list.length === 1 ? "order" : "orders"}{search.trim() ? ` matching “${search.trim()}”` : ""}</p>
        {body}
      </div>

      {openOrder && <OrderDialog key={openOrder._id} order={openOrder} now={now} superAdmin={superAdmin} products={products} lastUsed={lastSupplierByProduct(orders, openOrder._id)} onChanged={load} onClose={() => setOpenId(null)} />}
      {composing && <WhatsAppComposer orders={orders} onClose={() => setComposing(false)} />}
      {starting && <NewOrderDialog products={products} busy={busy} onStart={startOrder} onClose={() => setStarting(false)} />}
      {raising && <RaiseOrderDialog onClose={() => setRaising(false)} onCreated={async (created) => { setRaising(false); await load(); setOpenId(created._id); }} />}
      {dialog}
    </div>
  );
}
