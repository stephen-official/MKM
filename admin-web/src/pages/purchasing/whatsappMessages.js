// WhatsApp messages for the admin group (Anand, 2026-11-21), in English and Telugu, from his reworked message sheet
// (whatsapp-messages-reworked.csv, rows A01–A19) and its rules column. One greeting, then a section per update in the order they
// happened, one 📅 Delivery line and one "– {by}" at the end; with an order summary, the status comes after the updates.
import { isBought, purchasingWord } from "./purchasing.js";
import { lineDelivery } from "../sharedOrders/sharedOrders.js";

const refId = (ref) => String(ref?._id || ref || "");
const qty = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
// Telugu messages (Anand, 2026-11-23): the product's Telugu name when it has one, and the built-in units in Telugu; other units and
// names stay as they are. `lang` is set by groupMessage for the message being written.
const UNIT_TE = { kg: "కిలో", g: "గ్రాములు", L: "లీటర్లు", mL: "మి.లీ.", pcs: "పీసులు", dozen: "డజన్లు", packet: "ప్యాకెట్లు" };
let lang = "en";
const unitOf = (item) => { const symbol = item?.stockItemId?.unitId?.symbol || ""; return lang === "te" ? UNIT_TE[symbol] || symbol : symbol; };
const amount = (value, item) => `${qty(value)} ${unitOf(item)}`.trim();
const nameOf = (item) => (lang === "te" && item?.stockItemId?.nameTe) || item?.stockItemId?.name || "Item";
/** "Fri 27 Nov" or, with the time, "Mon 24 Nov, 5 PM" (India time). */
export const shortDay = (value, withTime = false) => {
  if (!value) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })
    .formatToParts(new Date(value)).map((part) => [part.type, part.value]));
  const day = `${parts.weekday} ${parts.day} ${parts.month}`;
  if (!withTime) return day;
  const minutes = parts.minute === "00" ? "" : `:${parts.minute}`;
  return `${day}, ${parts.hour}${minutes} ${String(parts.dayPeriod || "").toUpperCase()}`;
};

// Every fixed piece of wording, per language (A01–A19).
export const WORDS = {
  en: {
    hello: (who) => `Hello ${who}, order update:`, helloStatus: (who) => `Hello ${who}, order status:`, kitchens: "Kitchens",
    delivery: (d) => `📅 Delivery: ${d}`, reason: (r) => `💬 Reason: ${r}`, note: (n) => `💬 Note: ${n}`, status: (s) => `📌 ${s}`,
    raised: (k) => `🆕 Order raised for ${k}`, approvedAll: ["✅ Full order approved", "🔒 No new items now"], approved: (k) => `✅ Approved for ${k}`,
    rejected: (k) => `❌ Not approved for ${k}`, changed: (k) => `✏️ Changed for ${k}`, added: "Added", removed: "Removed",
    closed: ["🔒 Order closed", "• No new items now"], closingMoved: "⏰ Closing time changed", was: "Was", now: "Now",
    bought: (s) => `🛒 Bought from ${s}`, pricesApproved: "💰 Prices approved", allCame: "📦 All items came from the supplier",
    someShort: "⚠️ Some items came short", gotOf: (item, got, ordered) => `• ${item}: ${got} of ${ordered}`,
    less: (k) => `⚠️ Less for ${k} (supplier sent less)`, notComing: (k) => `❌ Not coming to ${k}`, sent: (k) => `🚚 Sent to ${k}`,
    cancelled: "🚫 Order cancelled", restCancelled: "🚫 Rest of the order cancelled", completed: "✔️ Order closed (some items didn't come)",
    settled: (k) => `✅ Problem sorted for ${k}`,
    removedKitchen: (k) => `❌ ${k} taken off the order`, rejectedOrder: "🚫 Order rejected",
    remindHello: (who) => `Hello ${who}, delivery reminder:`, remindTap: "📲 When it reaches you, please tap \"Receive items\" in the kitchen app (Orders).",
    statusWords: { taking: "Taking items", approved: "Approved", bought: "Bought", sending: "Being sent", delivered: "Delivered", cancelled: "Cancelled", rejected: "Rejected" },
    reasons: {},
  },
  te: {
    hello: (who) => `హలో ${who}, ఆర్డర్ అప్‌డేట్:`, helloStatus: (who) => `హలో ${who}, ఆర్డర్ స్థితి:`, kitchens: "కిచెన్స్",
    delivery: (d) => `📅 డెలివరీ: ${d}`, reason: (r) => `💬 కారణం: ${r}`, note: (n) => `💬 గమనిక: ${n}`, status: (s) => `📌 ${s}`,
    raised: (k) => `🆕 ${k} కి ఆర్డర్ పెట్టాం`, approvedAll: ["✅ ఆర్డర్ మొత్తం ఆమోదించాం", "🔒 ఇక కొత్త సరుకులు చేర్చలేరు"], approved: (k) => `✅ ${k} ఆర్డర్ ఆమోదించాం`,
    rejected: (k) => `❌ ${k} ఆర్డర్ ఆమోదించలేదు`, changed: (k) => `✏️ ${k} ఆర్డర్‌లో మార్పు`, added: "చేర్చినవి", removed: "తీసేసినవి",
    closed: ["🔒 ఆర్డర్ మూసేశాం", "• ఇక కొత్త సరుకులు చేర్చలేరు"], closingMoved: "⏰ ఆర్డర్ మూసే సమయం మారింది", was: "ముందు", now: "ఇప్పుడు",
    bought: (s) => `🛒 ${s} దగ్గర సరుకులు కొన్నాం`, pricesApproved: "💰 ధరలు ఆమోదించాం", allCame: "📦 సప్లయర్ నుండి సరుకులు అన్నీ వచ్చాయి",
    someShort: "⚠️ కొన్ని సరుకులు తక్కువ వచ్చాయి", gotOf: (item, got, ordered) => `• ${item}: ${ordered} లో ${got} వచ్చింది`,
    less: (k) => `⚠️ ${k} కి తక్కువ వస్తుంది (సప్లయర్ తక్కువ పంపారు)`, notComing: (k) => `❌ ఇవి ${k} కి రావు`, sent: (k) => `🚚 ${k} కి పంపాం`,
    cancelled: "🚫 ఆర్డర్ రద్దు చేశాం", restCancelled: "🚫 మిగిలిన ఆర్డర్ రద్దు చేశాం", completed: "✔️ ఆర్డర్ ముగించాం (కొన్ని సరుకులు రాలేదు)",
    settled: (k) => `✅ ${k} సమస్య పరిష్కరించాం`,
    removedKitchen: (k) => `❌ ${k} ని ఆర్డర్ నుండి తీసేశాం`, rejectedOrder: "🚫 ఆర్డర్ తిరస్కరించాం",
    remindHello: (who) => `హలో ${who}, డెలివరీ రిమైండర్:`, remindTap: "📲 సరుకులు అందాక, కిచెన్ యాప్‌లో (Orders) \"Receive items\" నొక్కండి.",
    statusWords: { taking: "ఆర్డర్ తెరిచి ఉంది", approved: "ఆమోదం అయింది", bought: "సరుకులు కొన్నాం", sending: "కిచెన్లకు పంపుతున్నాం", delivered: "కిచెన్లకు అందాయి", cancelled: "రద్దు అయింది", rejected: "తిరస్కరించబడింది" },
    // Reasons the app writes itself, in Telugu (A15); anything typed stays as typed.
    reasons: { "the supplier sent less": "సప్లయర్ తక్కువ పంపారు", "the supplier did not send it": "సప్లయర్ పంపలేదు" },
  },
};

/** The status word for the order summary (A01): Planning → Taking items, To buy → Approved, Bought / Yet to receive → Bought,
 *  To send / On the way / Problem → Being sent, Delivered, Cancelled. */
export const statusWord = (order, language = "en", now = new Date()) => {
  const words = WORDS[language].statusWords;
  const word = purchasingWord(order, now);
  if (word === "open" || word === "closed") return words.taking;
  if (word === "toBuy") return words.approved;
  if (isBought(order) || word === "toReceive") return words.bought;
  if (word === "delivered") return words.delivered;
  if (word === "cancelled") return words.cancelled;
  if (word === "rejected") return words.rejected;
  return words.sending;
};

const bullets = (items, max = Infinity) => (items.length > max ? [] : items.map((item) => `• ${nameOf(item)} – ${amount(item.qtyBaseUnit, item)}`));
const kitchenOf = (event, order) => event?.godownId?.name || (order?.contributions || []).find((share) => refId(share.godownId) === refId(event?.godownId))?.godownId?.name || "Kitchen";
const reasonText = (note, w) => {
  const plain = String(note || "").replace(/^Not delivered:\s*/, "").trim();
  return w.reasons[plain] || plain;
};
const supplierNames = (order) => [...new Set([order?.supplier?.name, ...(order?.supplierByProduct || []).map((entry) => entry.supplierId?.name)].filter(Boolean))].join(", ");

/**
 * One update's lines, without greeting, delivery or signature: { lines, delivery } (delivery: the 📅 line belongs to it).
 * Null for an update that has no message (kitchen entries, small saves).
 */
export const updateSection = (event, order, language = "en", { withKitchens = true } = {}) => {
  const w = WORDS[language];
  const kitchen = kitchenOf(event, order);
  const items = event?.items || [];
  const note = String(event?.note || "");
  switch (event?.action) {
    case "raised": return { lines: [w.raised(kitchen), ...bullets(items)], delivery: true };
    case "approved": {
      if (event.godownId) return { lines: [w.approved(kitchen), ...bullets(items)], delivery: true };
      // The whole order approved (Anand, 2026-11-23): every kitchen with its items, unless the order summary already lists them.
      const blocks = withKitchens ? summaryBlocks(order) : [];
      return { lines: [...w.approvedAll, ...(blocks.length ? ["", blocks.join("\n\n")] : [])], delivery: true };
    }
    case "rejected": {
      // Taken off a To buy order by the super admin (2026-11-24): the kitchen and the reason, no bullets.
      if (event.fromStatus === "approved") return { lines: [w.removedKitchen(kitchen), ...(note ? [w.reason(note)] : [])], delivery: false };
      // A whole kitchen turned down: no bullets (its kitchen carries the same rejection time).
      const share = (order?.contributions || []).find((s) => refId(s.godownId) === refId(event.godownId));
      const whole = Boolean(share?.rejectedAt) && Math.abs(new Date(share.rejectedAt) - new Date(event.at)) < 5000;
      return { lines: [w.rejected(kitchen), ...(whole ? [] : bullets(items)), ...(note ? [w.reason(note)] : [])], delivery: false };
    }
    case "quantity_changed": {
      const item = items[0];
      const line = `• ${nameOf(item)}: ${qty(item?.fromQtyBaseUnit)} → ${amount(item?.qtyBaseUnit, item)}`; // "Rice: 10 → 8 kg"
      return { lines: [/supplier sent less/i.test(note) ? w.less(kitchen) : w.changed(kitchen), line], delivery: true };
    }
    case "items_changed": return {
      lines: [w.changed(kitchen), ...items.map((item) => (item.fromQtyBaseUnit == null ? `• ${w.added}: ${nameOf(item)} – ${amount(item.qtyBaseUnit, item)}`
        : item.qtyBaseUnit == null ? `• ${w.removed}: ${nameOf(item)}`
          : `• ${nameOf(item)}: ${qty(item.fromQtyBaseUnit)} → ${amount(item.qtyBaseUnit, item)}`))],
      delivery: true,
    };
    case "closing_time_changed": return { lines: [w.closingMoved, ...(event.fromClosesAt ? [`• ${w.was}: ${shortDay(event.fromClosesAt, true)}`] : []), `• ${w.now}: ${shortDay(event.toClosesAt, true)}`], delivery: false };
    case "status_changed":
      if (event.toStatus === "closed") return { lines: [...w.closed], delivery: true };
      if (event.toStatus === "ordered") return { lines: [w.bought(supplierNames(order) || "the suppliers")], delivery: true };
      if (event.toStatus === "cancelled") {
        // Rejected in Planning (open or waiting for approval) reads as rejected, like Planning › Rejected (2026-11-24).
        const first = event.fromStatus === "ordered" ? w.restCancelled : ["open", "closed"].includes(event.fromStatus) ? w.rejectedOrder : w.cancelled;
        return { lines: [first, ...(note ? [w.reason(note)] : [])], delivery: false };
      }
      return null;
    case "dispatched": return { lines: [w.sent(kitchen), ...bullets(items)], delivery: false };
    case "completed": return { lines: [w.completed, ...(note ? [w.note(note)] : [])], delivery: false };
    case "lines_closed": return { lines: [w.notComing(kitchen), ...bullets(items), ...(note ? [w.reason(reasonText(note, w))] : [])], delivery: false };
    case "problem_settled": return { lines: [w.settled(kitchen), ...bullets(items), ...(note ? [w.note(note)] : [])], delivery: false };
    case "purchase_updated":
      if (/^Prices approved/.test(note)) return { lines: [w.pricesApproved], delivery: true };
      if (/^Checked what arrived/.test(note)) {
        const short = items.filter((item) => item.fromQtyBaseUnit != null && Number(item.qtyBaseUnit) < Number(item.fromQtyBaseUnit));
        return short.length
          ? { lines: [w.someShort, ...short.map((item) => w.gotOf(nameOf(item), amount(item.qtyBaseUnit, item), amount(item.fromQtyBaseUnit, item)))], delivery: false }
          : { lines: [w.allCame, ...bullets(items, 8)], delivery: false };
      }
      return null;
    default: return null;
  }
};

/** A01: each kitchen with its items still wanted, one block per kitchen. */
const summaryBlocks = (order) => (order?.contributions || []).map((share) => {
  const live = (share.items || []).filter((line) => !line.rejectedAt);
  return live.length ? [share.godownId?.name || "Kitchen", ...live.map((line) => `• ${nameOf(line)} – ${amount(line.qtyBaseUnit, line)}`)].join("\n") : "";
}).filter(Boolean);

/**
 * The whole WhatsApp message (A01–A19). Updates come first (one greeting: the kitchen's name when every update is about that
 * kitchen, else "Kitchens"), then, with `summary`, the order's status and kitchens. One 📅 Delivery line; no signature line
 * (Anand, 2026-11-23: not needed).
 */
export const groupMessage = (order, { summary = false, events = [] } = {}, language = "en", now = new Date()) => {
  lang = language === "te" ? "te" : "en";
  const w = WORDS[language];
  const sections = events.map((event) => ({ event, section: updateSection(event, order, language, { withKitchens: !summary }) })).filter((entry) => entry.section);
  const delivery = order?.neededBy ? w.delivery(shortDay(order.neededBy)) : "";
  if (!sections.length && !summary) return "";
  if (!sections.length) {
    return [w.helloStatus(w.kitchens), w.status(statusWord(order, language, now)), ...(delivery ? [delivery] : []), "", summaryBlocks(order).join("\n\n")].join("\n").trimEnd();
  }
  const kitchens = new Set(sections.map(({ event }) => (event.godownId ? refId(event.godownId) : "*")));
  const one = !summary && kitchens.size === 1 && !kitchens.has("*") ? kitchenOf(sections[0].event, order) : w.kitchens;
  const body = sections.map(({ section }) => section.lines.join("\n")).join("\n\n");
  const needsDelivery = summary || sections.some(({ section }) => section.delivery);
  return [
    w.hello(one), body,
    ...(summary
      ? ["", w.status(statusWord(order, language, now)), ...(delivery ? [delivery] : []), "", summaryBlocks(order).join("\n\n")]
      : needsDelivery && delivery ? [delivery] : []),
  ].join("\n");
};

/** The kitchens that were sent items and have not tapped Receive yet, each with those items (On the way). */
export const awaitingReceipt = (order) => (order?.contributions || [])
  .map((share) => ({ share, lines: (share.items || []).filter((line) => lineDelivery(line, share) === "On the way") }))
  .filter((entry) => entry.lines.length > 0);

/**
 * Reminder to kitchens that forgot to receive (Anand, 2026-11-24, Distribution › On the way): what was sent to each and a nudge to
 * tap "Receive items". `kitchenId` = one kitchen (greeted by name); none = every kitchen still waiting ("Kitchens").
 */
export const receiveReminder = (order, kitchenId = null, language = "en") => {
  lang = language === "te" ? "te" : "en";
  const w = WORDS[lang];
  const waiting = awaitingReceipt(order).filter(({ share }) => !kitchenId || refId(share.godownId) === String(kitchenId));
  if (!waiting.length) return "";
  const who = kitchenId ? waiting[0].share.godownId?.name || "Kitchen" : w.kitchens;
  const blocks = waiting.map(({ share, lines }) => [w.sent(share.godownId?.name || "Kitchen"), ...bullets(lines)].join("\n"));
  return [w.remindHello(who), blocks.join("\n\n"), "", w.remindTap].join("\n");
};
