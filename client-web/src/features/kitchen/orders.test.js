import test from "node:test";
import assert from "node:assert/strict";
import { adminChanges, canEditShare, canJoin, closesInText, deliveryDateText, draftCounts, hasArriving, kitchenStage, lineState, myShare, needsQuantity, orderSourceLabel, orderTimeline, otherOpenOrders, myOrders, kitchenEventText, kitchenHistory, withOrderProducts } from "./orders.js";

const me = "kitchenA";
const now = new Date("2026-10-18T04:30:00.000Z"); // 10:00 in India
const at = (hours) => new Date(now.getTime() + hours * 3_600_000).toISOString();
const share = (godownId, extra = {}) => ({ godownId: { _id: godownId, name: godownId }, addedAt: at(-1), approvedAt: null, dispatchedAt: null, deliveredAt: null, items: [], ...extra });
const order = (extra = {}) => ({ _id: "o1", status: "open", closesAt: at(48), neededBy: at(168), statusChangedAt: null, contributions: [share(me)], ...extra });

test("a kitchen's stage follows its own share, not other kitchens'", () => {
  assert.equal(kitchenStage(order(), me), "requested");
  assert.equal(kitchenStage(order({ contributions: [share(me, { approvedAt: at(-1) })] }), me), "approved");
  assert.equal(kitchenStage(order({ status: "approved" }), me), "approved");
  assert.equal(kitchenStage(order({ status: "ordered" }), me), "ordered");
  assert.equal(kitchenStage(order({ status: "ordered", contributions: [share(me, { dispatchedAt: at(-1) }), share("kitchenB")] }), me), "dispatched");
  assert.equal(kitchenStage(order({ status: "ordered", contributions: [share(me), share("kitchenB", { dispatchedAt: at(-1) })] }), me), "ordered");
  assert.equal(kitchenStage(order({ status: "ordered", contributions: [share(me, { dispatchedAt: at(-2), deliveredAt: at(-1) })] }), me), "delivered");
  assert.equal(kitchenStage(order({ status: "cancelled" }), me), "cancelled");
  // Closed but not yet approved is still waiting for the admin, i.e. "requested".
  assert.equal(kitchenStage(order({ status: "closed" }), me), "requested");
});

test("a line with an open problem is neither on the way nor received", () => {
  const line = { dispatchedAt: at(-2), deliveredAt: null, ticketId: { status: "open", reason: "short" } };
  assert.equal(lineState(line, share(me)), "problem");
  assert.equal(lineState({ ...line, deliveredAt: at(-1) }, share(me)), "received", "settled by the admin");
  assert.equal(hasArriving(order({ status: "ordered", contributions: [share(me, { items: [line] })] }), me), false);
});

test("the timeline marks steps done up to the kitchen's stage, with their dates", () => {
  const steps = orderTimeline(order({ status: "ordered", statusChangedAt: at(-3), contributions: [share(me, { approvedAt: at(-5), dispatchedAt: at(-1) })] }), me);
  assert.deepEqual(steps.map((step) => [step.key, step.done, step.current]), [
    ["requested", true, false], ["approved", true, false], ["ordered", true, false], ["dispatched", true, true], ["delivered", false, false],
  ]);
  assert.deepEqual(steps.map((step) => step.label), ["Requested", "Approved", "Ordered", "Dispatched", "Delivered"]);
  assert.equal(steps[0].at, at(-1));
  assert.equal(steps[3].at, at(-1));
  assert.equal(steps[4].at, null);
});

test("joining is offered only on open orders still taking items that the kitchen is not on", () => {
  const others = order({ contributions: [share("kitchenB")] });
  assert.equal(canJoin(others, me, now), true);
  assert.equal(canJoin(order(), me, now), false, "already on it");
  assert.equal(canJoin({ ...others, closesAt: at(-1) }, me, now), false, "window passed");
  assert.equal(canJoin({ ...others, status: "approved" }, me, now), false);
  const list = [others, order({ _id: "o2" }), { ...others, _id: "o3", status: "closed" }];
  assert.deepEqual(otherOpenOrders(list, me, now).map((o) => o._id), ["o1"]);
  assert.deepEqual(myOrders(list, me).map((o) => o._id), ["o2"]);
  assert.equal(myShare(order(), me).godownId._id, me);
  assert.equal(myShare(others, me), null);
});

test("closing time reads simply", () => {
  assert.equal(closesInText(at(52), now), "Closes in 2 days 4 h");
  assert.equal(closesInText(at(5.5), now), "Closes in 5 h 30 min");
  assert.equal(closesInText(at(0.25), now), "Closes in 15 min");
  assert.equal(closesInText(at(-1), now), "Ordering closed");
});

test("delivery dates read as Indian dates, with a time for emergencies", () => {
  assert.equal(deliveryDateText(at(168)), "Sun, 25 Oct");
  assert.equal(deliveryDateText(at(1), { withTime: true }), "Sun, 18 Oct, 11:00 am");
});

test("lines sent on different days: the stage, each line and what can be received", () => {
  const rice = { stockItemId: "rice", dispatchedAt: at(-2), deliveredAt: null };
  const dal = { stockItemId: "dal", dispatchedAt: null, deliveredAt: null };
  const partly = order({ status: "ordered", contributions: [share(me, { items: [rice, dal] })] });
  assert.equal(kitchenStage(partly, me), "dispatched", "something is on the way");
  assert.equal(hasArriving(partly, me), true);
  assert.deepEqual([lineState(rice, myShare(partly, me)), lineState(dal, myShare(partly, me))], ["on_the_way", "not_sent"]);
  assert.equal(orderTimeline(partly, me)[3].at, at(-2), "dispatched shows when the first line left");

  const riceIn = order({ status: "ordered", contributions: [share(me, { items: [{ ...rice, deliveredAt: at(-1) }, dal] })] });
  assert.equal(hasArriving(riceIn, me), false, "the dal has not been sent yet");
  assert.equal(lineState(riceIn.contributions[0].items[0], myShare(riceIn, me)), "received");
  assert.equal(kitchenStage(riceIn, me), "dispatched", "not delivered until every line has arrived");

  // Shares dispatched whole before lines were tracked.
  const old = order({ status: "ordered", contributions: [share(me, { dispatchedAt: at(-1), items: [{ stockItemId: "rice" }] })] });
  assert.equal(hasArriving(old, me), true);
  assert.equal(lineState(old.contributions[0].items[0], myShare(old, me)), "on_the_way");
});

test("an order draft counts its items and the ones still missing a quantity", () => {
  const draft = { rice: { qty: "2", packId: "base" }, oil: { qty: "", packId: "base", needsQty: true }, salt: { qty: "1", packId: "base", needsQty: true }, atta: { qty: "", packId: "base" } };
  assert.deepEqual(draftCounts(draft), { items: 3, missing: 1 });
  assert.deepEqual(draftCounts({}), { items: 0, missing: 0 });
  assert.deepEqual(draftCounts(undefined), { items: 0, missing: 0 });
  // Only a Home-added item with no amount yet is "missing"; a typed amount clears it, and an ordinary empty entry is just ignored.
  assert.equal(needsQuantity(draft.oil), true);
  assert.equal(needsQuantity(draft.salt), false);
  assert.equal(needsQuantity(draft.atta), false);
});

test("a rejected line is never on the way or received, even when its share was sent", () => {
  const rejected = { rejectedAt: at(-3), rejectionReason: "Not this week" };
  assert.equal(lineState(rejected, share(me)), "rejected");
  assert.equal(lineState(rejected, share(me, { dispatchedAt: at(-1), deliveredAt: at(0) })), "rejected");
  const sentShare = share(me, { dispatchedAt: at(-1), items: [rejected, { dispatchedAt: at(-1) }] });
  assert.equal(hasArriving(order({ status: "ordered", contributions: [sentShare] }), me), true);
  assert.equal(hasArriving(order({ status: "ordered", contributions: [share(me, { items: [rejected] })] }), me), false);
});

test("a kitchen whose items were all rejected sees Not approved, and cannot edit a rejected share", () => {
  const rejected = { rejectedAt: at(-3), rejectionReason: "Kitchen closed" };
  const allRejected = share(me, { rejectedAt: at(-3), rejectionReason: "Kitchen closed", items: [rejected] });
  assert.equal(kitchenStage(order({ contributions: [allRejected] }), me), "rejected");
  assert.equal(kitchenStage(order({ status: "ordered", contributions: [allRejected] }), me), "rejected");
  assert.equal(kitchenStage(order({ contributions: [share(me, { items: [rejected, { approvedAt: at(-1) }] })] }), me), "requested", "approved items still go ahead");
  assert.equal(canEditShare(order({ contributions: [share(me, { items: [rejected, {}] })] }), me, now), true, "a rejected line alone does not lock the rest");
  assert.equal(canEditShare(order({ contributions: [allRejected] }), me, now), false);
});

test("an order the office raised for the kitchen says so", () => {
  assert.equal(orderSourceLabel({ source: "admin" }), "Sent by the office");
  assert.equal(orderSourceLabel({ source: "kitchen" }), null);
  assert.equal(orderSourceLabel({}), null);
});

test("an order's products are offered when editing, even ones the kitchen holds no stock of yet", () => {
  const rice = { _id: "rice", name: "Rice", unitId: { symbol: "kg" }, imageUrl: "r.jpg", soldInPacks: true, packs: [{ _id: "bag", name: "25 kg bag", size: 25 }] };
  const oil = { _id: "oil", name: "Oil", unitId: { symbol: "L" } };
  const dal = { _id: "dal", name: "Dal", unitId: { symbol: "kg" } };
  const held = [{ _id: "oil", name: "Oil", unit: "L", currentQty: 4 }];
  const mine = share(me, { items: [{ stockItemId: rice, packId: "bag", packQuantity: 2 }, { stockItemId: oil }, { stockItemId: dal, rejectedAt: at(-1) }] });
  const offered = withOrderProducts(held, mine);
  assert.deepEqual(offered.map((product) => product._id), ["oil", "rice"], "held stock first, rejected products left out");
  assert.equal(offered[0], held[0], "a product the kitchen holds keeps its stock figures");
  assert.deepEqual(offered[1], { _id: "rice", name: "Rice", unit: "kg", image: "r.jpg", soldInPacks: true, packs: [{ _id: "bag", name: "25 kg bag", size: 25 }], currentQty: 0, thresholdBaseUnit: 0, available: true });
  assert.equal(withOrderProducts(held, null), held);
});

test("the kitchen's history reads from the kitchen's side, newest first", () => {
  const rice = { stockItemId: { name: "Rice", unitId: { symbol: "kg" } }, qtyBaseUnit: 10 };
  const ev = (action, extra = {}) => ({ action, at: at(0), actorRole: "admin", actorId: { name: "Asha" }, godownId: { _id: me }, items: [], fromStatus: null, toStatus: null, note: "", ...extra });
  const cook = { actorRole: "kitchen", actorId: { name: "Cook A" } };
  const cases = [
    [ev("raised", { items: [rice] }), "The office raised this order for your kitchen: Rice"],
    [ev("raised", { ...cook, items: [rice] }), "Cook A asked for Rice"],
    [ev("joined", { ...cook, items: [rice] }), "Cook A added your items: Rice"],
    [ev("edited", { ...cook, items: [rice] }), "Cook A changed your items: Rice"],
    [ev("left", cook), "Cook A took your items off this order"],
    [ev("approved", { items: [rice] }), "The office approved Rice"],
    [ev("approved", { godownId: null, toStatus: "approved" }), "The office approved the order"],
    [ev("rejected", { items: [rice], note: "In stock" }), "The office did not approve Rice: In stock"],
    [ev("quantity_changed", { items: [{ ...rice, qtyBaseUnit: 6, fromQtyBaseUnit: 10 }] }), "The office changed Rice from 10 kg to 6 kg"],
    [ev("quantity_changed", { items: [{ ...rice, qtyBaseUnit: 24, fromQtyBaseUnit: 30 }], note: "The supplier sent less" }), "The office changed Rice from 30 kg to 24 kg: The supplier sent less"],
    [ev("items_changed", { items: [{ ...rice, fromQtyBaseUnit: 10, qtyBaseUnit: 8 }, { stockItemId: { name: "Dal", unitId: { symbol: "kg" } }, fromQtyBaseUnit: null, qtyBaseUnit: 3 }, { stockItemId: { name: "Oats" }, fromQtyBaseUnit: 2, qtyBaseUnit: null }] }),
      "The office changed your items: Rice 10 → 8 kg, Dal 3 kg added, Oats removed"],
    [ev("closing_time_changed", { godownId: null, fromClosesAt: "2026-11-04T06:30:00.000Z", toClosesAt: "2026-11-05T12:00:00.000Z" }), "The office moved the closing time to Thu, 5 Nov, 5:30 pm"],
    [ev("purchase_updated", { godownId: null, note: "Invoice INV-7" }), "The office updated the purchase details: Invoice INV-7"],
    [ev("status_changed", { godownId: null, actorRole: "system", actorId: null, toStatus: "closed" }), "Ordering closed"],
    [ev("status_changed", { godownId: null, toStatus: "closed" }), "The office closed the order to new items"],
    [ev("status_changed", { godownId: null, toStatus: "ordered", note: "Supplier Sri Lakshmi Traders" }), "The office placed the order: Supplier Sri Lakshmi Traders"],
    [ev("status_changed", { godownId: null, toStatus: "cancelled", note: "Supplier closed" }), "The office cancelled the order: Supplier closed"],
    [ev("dispatched", { items: [rice] }), "The office sent Rice"],
    [ev("received", { ...cook, items: [rice] }), "Cook A received Rice"],
    [ev("problem_raised", { ...cook, items: [rice], note: "short" }), "Cook A reported a problem with Rice: short"],
    [ev("problem_settled", { items: [rice], note: "Accepted 60 of 100" }), "The office settled the problem with Rice: Accepted 60 of 100"],
  ];
  for (const [event, text] of cases) assert.equal(kitchenEventText(event), text, event.action);
  assert.equal(kitchenEventText(ev("raised", { actorRole: "kitchen", actorId: null, items: [rice] })), "Your kitchen asked for Rice");

  const history = kitchenHistory({ events: [ev("raised", { at: at(-2) }), ev("approved", { at: at(-1) })] });
  assert.deepEqual(history.map((entry) => entry.action), ["approved", "raised"]);
  assert.deepEqual(kitchenHistory({}), []);
});

const kgUnit = { symbol: "kg" };
const changeLine = (id, name, qtyBaseUnit) => ({ stockItemId: { _id: id, name, unitId: kgUnit }, qtyBaseUnit });

test("adminChanges lists what went up, down, was added or removed, and leaves out the rest", () => {
  const share = {
    adminChange: { before: [changeLine("r", "Rice", 10), changeLine("d", "Dal", 4), changeLine("s", "Salt", 1), changeLine("o", "Oats", 2)] },
    items: [changeLine("r", "Rice", 8), changeLine("d", "Dal", 6), changeLine("s", "Salt", 1), changeLine("u", "Sugar", 3)],
  };
  assert.deepEqual(adminChanges(share), [
    { id: "r", name: "Rice", unit: "kg", before: 10, after: 8, kind: "down" },
    { id: "d", name: "Dal", unit: "kg", before: 4, after: 6, kind: "up" },
    { id: "o", name: "Oats", unit: "kg", before: 2, after: null, kind: "removed" },
    { id: "u", name: "Sugar", unit: "kg", before: null, after: 3, kind: "added" },
  ]);
});

test("adminChanges is empty when there is no change to show", () => {
  assert.deepEqual(adminChanges({ adminChange: null, items: [changeLine("r", "Rice", 1)] }), []);
  assert.deepEqual(adminChanges(null), []);
});

test("closed lines: an order completed or cancelled short reads as Not delivered, not Not approved", async () => {
  const { isClosedLine, lineState, closedReason, kitchenHistory } = await import("./orders.js");
  const closed = { rejectedAt: "2026-11-16T10:00:00Z", rejectionReason: "Not delivered: the order was completed without this item. Supplier is out of dal" };
  const rejected = { rejectedAt: "2026-11-16T10:00:00Z", rejectionReason: "Dal is still in stock" };
  assert.equal(isClosedLine(closed), true);
  assert.equal(isClosedLine(rejected), false);
  assert.equal(lineState(closed, {}), "closed");
  assert.equal(lineState(rejected, {}), "rejected");
  assert.equal(closedReason({ items: [closed, closed] }), "the order was completed without this item. Supplier is out of dal");
  assert.equal(closedReason({ items: [closed, rejected] }), "");
  assert.equal(closedReason({ items: [] }), "");
  assert.equal(kitchenHistory({ events: [{ action: "completed" }, { action: "lines_closed" }] }).length, 2);
});
