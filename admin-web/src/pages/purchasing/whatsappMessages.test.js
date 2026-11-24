import { describe, expect, it } from "vitest";
import { awaitingReceipt, groupMessage, receiveReminder, shortDay, statusWord } from "./whatsappMessages.js";

// Anand's reworked message sheet (2026-11-21), rows A01–A19, in English and Telugu.
const kg = { symbol: "kg" };
const rice = { _id: "rice", name: "Rice", unitId: kg };
const dal = { _id: "dal", name: "Dal", unitId: kg };
const junior = { _id: "kA", name: "Junior" };
const main = { _id: "kB", name: "Main" };
const by = { actorRole: "admin", actorId: { name: "Ravi" }, at: "2026-11-21T05:00:00Z" };
const order = {
  status: "approved", neededBy: "2026-11-27T06:00:00Z", supplier: { name: "Sri Lakshmi" },
  contributions: [{ godownId: junior, items: [{ stockItemId: rice, qtyBaseUnit: 20 }] }, { godownId: main, items: [{ stockItemId: dal, qtyBaseUnit: 4 }] }],
};
const now = new Date("2026-11-21T06:00:00Z");

describe("dates", () => {
  it("read like Fri 27 Nov and Mon 24 Nov, 5 PM", () => {
    expect(shortDay("2026-11-27T06:00:00Z")).toBe("Fri 27 Nov");
    expect(shortDay("2026-11-24T11:30:00Z", true)).toBe("Tue 24 Nov, 5 PM");
    expect(shortDay("2026-11-24T11:45:00Z", true)).toBe("Tue 24 Nov, 5:15 PM");
  });
});

describe("A01 order summary", () => {
  it("one block per kitchen under the status and delivery", () => {
    expect(groupMessage(order, { summary: true }, "en", now)).toBe("Hello Kitchens, order status:\n📌 Approved\n📅 Delivery: Fri 27 Nov\n\nJunior\n• Rice – 20 kg\n\nMain\n• Dal – 4 kg");
    expect(groupMessage(order, { summary: true }, "te", now).split("\n").slice(0, 3)).toEqual(["హలో కిచెన్స్, ఆర్డర్ స్థితి:", "📌 ఆమోదం అయింది", "📅 డెలివరీ: Fri 27 Nov"]);
  });
  it("uses the six status words", () => {
    expect(statusWord({ ...order, status: "open" })).toBe("Taking items");
    expect(statusWord({ ...order, status: "ordered" })).toBe("Bought");
    expect(statusWord({ ...order, status: "cancelled" }, "te")).toBe("రద్దు అయింది");
  });
});

describe("updates", () => {
  it("A04 one kitchen approved: its name in the greeting, a bullet per item, delivery", () => {
    const e = { ...by, action: "approved", godownId: junior, items: [{ stockItemId: rice, qtyBaseUnit: 20 }] };
    expect(groupMessage(order, { events: [e] })).toBe("Hello Junior, order update:\n✅ Approved for Junior\n• Rice – 20 kg\n📅 Delivery: Fri 27 Nov");
    expect(groupMessage(order, { events: [e] }, "te")).toBe("హలో Junior, ఆర్డర్ అప్‌డేట్:\n✅ Junior ఆర్డర్ ఆమోదించాం\n• Rice – 20 కిలో\n📅 డెలివరీ: Fri 27 Nov");
  });
  it("two kitchens: Hello Kitchens and one block per kitchen", () => {
    const a = { ...by, action: "dispatched", godownId: junior, items: [{ stockItemId: rice, qtyBaseUnit: 20 }] };
    const b = { ...by, action: "dispatched", godownId: main, items: [{ stockItemId: dal, qtyBaseUnit: 4 }] };
    expect(groupMessage(order, { events: [a, b] })).toBe("Hello Kitchens, order update:\n🚚 Sent to Junior\n• Rice – 20 kg\n\n🚚 Sent to Main\n• Dal – 4 kg");
  });
  it("A03 and A08 go to all kitchens", () => {
    // The whole order approved lists every kitchen with its items (Anand, 2026-11-23).
    expect(groupMessage(order, { events: [{ ...by, action: "approved", godownId: null }] })).toBe("Hello Kitchens, order update:\n✅ Full order approved\n🔒 No new items now\n\nJunior\n• Rice – 20 kg\n\nMain\n• Dal – 4 kg\n📅 Delivery: Fri 27 Nov");
    // With the order summary ticked, the kitchens are listed once, in the summary.
    expect(groupMessage(order, { summary: true, events: [{ ...by, action: "approved", godownId: null }] }, "en", now).match(/Junior/g)).toHaveLength(1);
    expect(groupMessage(order, { events: [{ ...by, action: "status_changed", toStatus: "closed" }] }, "te")).toBe("హలో కిచెన్స్, ఆర్డర్ అప్‌డేట్:\n🔒 ఆర్డర్ మూసేశాం\n• ఇక కొత్త సరుకులు చేర్చలేరు\n📅 డెలివరీ: Fri 27 Nov");
  });
  it("A05 rejected: no delivery; a whole kitchen has no bullets", () => {
    const one = { ...by, action: "rejected", godownId: junior, items: [{ stockItemId: rice, qtyBaseUnit: 20 }], note: "In stock" };
    expect(groupMessage(order, { events: [one] })).toBe("Hello Junior, order update:\n❌ Not approved for Junior\n• Rice – 20 kg\n💬 Reason: In stock");
    const whole = { ...order, contributions: [{ ...order.contributions[0], rejectedAt: by.at }, order.contributions[1]] };
    expect(groupMessage(whole, { events: [one] })).toBe("Hello Junior, order update:\n❌ Not approved for Junior\n💬 Reason: In stock");
  });
  it("A06 / A14 / A07 changes", () => {
    const change = { ...by, action: "quantity_changed", godownId: junior, items: [{ stockItemId: rice, fromQtyBaseUnit: 30, qtyBaseUnit: 24 }] };
    expect(groupMessage(order, { events: [change] }).split("\n")[1]).toBe("✏️ Changed for Junior");
    expect(groupMessage(order, { events: [{ ...change, note: "The supplier sent less" }] }, "te").split("\n").slice(1, 3)).toEqual(["⚠️ Junior కి తక్కువ వస్తుంది (సప్లయర్ తక్కువ పంపారు)", "• Rice: 30 → 24 కిలో"]);
    const list = { ...by, action: "items_changed", godownId: junior, items: [
      { stockItemId: rice, fromQtyBaseUnit: 10, qtyBaseUnit: 8 }, { stockItemId: dal, fromQtyBaseUnit: null, qtyBaseUnit: 3 }, { stockItemId: { name: "Oats" }, fromQtyBaseUnit: 2, qtyBaseUnit: null },
    ] };
    expect(groupMessage(order, { events: [list] })).toBe("Hello Junior, order update:\n✏️ Changed for Junior\n• Rice: 10 → 8 kg\n• Added: Dal – 3 kg\n• Removed: Oats\n📅 Delivery: Fri 27 Nov");
  });
  it("A09 closing time, A10 bought, A11 prices, A17 cancelled (the rest)", () => {
    const moved = { ...by, action: "closing_time_changed", fromClosesAt: "2026-11-23T11:30:00Z", toClosesAt: "2026-11-24T11:30:00Z" };
    expect(groupMessage(order, { events: [moved] })).toBe("Hello Kitchens, order update:\n⏰ Closing time changed\n• Was: Mon 23 Nov, 5 PM\n• Now: Tue 24 Nov, 5 PM");
    expect(groupMessage(order, { events: [{ ...by, action: "status_changed", toStatus: "ordered" }] }).split("\n")[1]).toBe("🛒 Bought from Sri Lakshmi");
    expect(groupMessage(order, { events: [{ ...by, action: "purchase_updated", note: "Prices approved" }] }, "te").split("\n")[1]).toBe("💰 ధరలు ఆమోదించాం");
    expect(groupMessage(order, { events: [{ ...by, action: "status_changed", toStatus: "cancelled", fromStatus: "ordered", note: "" }] })).toBe("Hello Kitchens, order update:\n🚫 Rest of the order cancelled");
  });
  it("A12 / A13 what arrived, A15 not coming with the reason in Telugu", () => {
    const all = { ...by, action: "purchase_updated", note: "Checked what arrived: all came", items: [{ stockItemId: rice, qtyBaseUnit: 20, fromQtyBaseUnit: 20 }] };
    expect(groupMessage(order, { events: [all] })).toBe("Hello Kitchens, order update:\n📦 All items came from the supplier\n• Rice – 20 kg");
    const short = { ...all, note: "Checked what arrived: 1 item came short", items: [{ stockItemId: rice, qtyBaseUnit: 8, fromQtyBaseUnit: 10 }] };
    expect(groupMessage(order, { events: [short] }, "te").split("\n").slice(1)).toEqual(["⚠️ కొన్ని సరుకులు తక్కువ వచ్చాయి", "• Rice: 10 కిలో లో 8 కిలో వచ్చింది", ]);
    const closed = { ...by, action: "lines_closed", godownId: main, items: [{ stockItemId: dal, qtyBaseUnit: 4 }], note: "Not delivered: the supplier did not send it" };
    expect(groupMessage(order, { events: [closed] }, "te")).toBe("హలో Main, ఆర్డర్ అప్‌డేట్:\n❌ ఇవి Main కి రావు\n• Dal – 4 కిలో\n💬 కారణం: సప్లయర్ పంపలేదు");
  });
  it("with a summary: Hello Kitchens, the update first, then the status", () => {
    const e = { ...by, action: "approved", godownId: junior, items: [{ stockItemId: rice, qtyBaseUnit: 20 }] };
    expect(groupMessage(order, { summary: true, events: [e] }, "en", now)).toBe("Hello Kitchens, order update:\n✅ Approved for Junior\n• Rice – 20 kg\n\n📌 Approved\n📅 Delivery: Fri 27 Nov\n\nJunior\n• Rice – 20 kg\n\nMain\n• Dal – 4 kg");
  });
});

describe("Telugu names and units", () => {
  it("use the product's Telugu name and the Telugu unit; English when there is none", () => {
    const o = { ...order, contributions: [{ godownId: junior, items: [{ stockItemId: { ...rice, nameTe: "బియ్యం" }, qtyBaseUnit: 20 }, { stockItemId: { _id: "x", name: "Salt", unitId: { symbol: "packet" } }, qtyBaseUnit: 2 }] }] };
    const text = groupMessage(o, { summary: true }, "te", now);
    expect(text).toContain("• బియ్యం – 20 కిలో");
    expect(text).toContain("• Salt – 2 ప్యాకెట్లు");
    expect(groupMessage(o, { summary: true }, "en", now)).toContain("• Rice – 20 kg");
  });
  it("has no signature line", () => {
    expect(groupMessage(order, { events: [{ ...by, action: "approved", godownId: null }] })).not.toContain("Ravi");
  });
});

describe("reminder to receive (Distribution › On the way)", () => {
  const sent = "2026-11-22T05:00:00Z";
  const shipped = {
    status: "ordered",
    contributions: [
      { godownId: junior, items: [{ stockItemId: rice, qtyBaseUnit: 20, dispatchedAt: sent }, { stockItemId: dal, qtyBaseUnit: 2 }] },
      { godownId: main, items: [{ stockItemId: dal, qtyBaseUnit: 4, dispatchedAt: sent, deliveredAt: sent }] },
      { godownId: { _id: "kC", name: "Annex" }, dispatchedAt: sent, items: [{ stockItemId: { ...dal, nameTe: "పప్పు" }, qtyBaseUnit: 3 }] },
    ],
  };

  it("lists only the kitchens with items sent and not received, and only those items", () => {
    expect(awaitingReceipt(shipped).map(({ share, lines }) => [share.godownId.name, lines.length])).toEqual([["Junior", 1], ["Annex", 1]]);
  });

  it("greets one kitchen by name", () => {
    expect(receiveReminder(shipped, "kA")).toBe('Hello Junior, delivery reminder:\n🚚 Sent to Junior\n• Rice – 20 kg\n\n📲 When it reaches you, please tap "Receive items" in the kitchen app (Orders).');
    expect(receiveReminder(shipped, "kB")).toBe("", "Main has received everything");
  });

  it("reminds every waiting kitchen at once, in Telugu too", () => {
    expect(receiveReminder(shipped)).toBe('Hello Kitchens, delivery reminder:\n🚚 Sent to Junior\n• Rice – 20 kg\n\n🚚 Sent to Annex\n• Dal – 3 kg\n\n📲 When it reaches you, please tap "Receive items" in the kitchen app (Orders).');
    expect(receiveReminder(shipped, "kC", "te")).toBe('హలో Annex, డెలివరీ రిమైండర్:\n🚚 Annex కి పంపాం\n• పప్పు – 3 కిలో\n\n📲 సరుకులు అందాక, కిచెన్ యాప్‌లో (Orders) "Receive items" నొక్కండి.');
  });
});

describe("To buy removals and Planning rejections (2026-11-24)", () => {
  it("a kitchen taken off a To buy order reads as removed, with the reason", () => {
    const removal = { ...by, action: "rejected", fromStatus: "approved", godownId: main, note: "Bought locally", items: [{ stockItemId: dal, qtyBaseUnit: 4 }] };
    expect(groupMessage(order, { events: [removal] })).toBe("Hello Main, order update:\n❌ Main taken off the order\n💬 Reason: Bought locally");
    expect(groupMessage(order, { events: [removal] }, "te")).toBe("హలో Main, ఆర్డర్ అప్‌డేట్:\n❌ Main ని ఆర్డర్ నుండి తీసేశాం\n💬 కారణం: Bought locally");
  });

  it("an order rejected in Planning reads as rejected; cancelled after approval stays cancelled", () => {
    const cancel = (fromStatus) => groupMessage(order, { events: [{ ...by, action: "status_changed", toStatus: "cancelled", fromStatus, note: "Not needed" }] });
    expect(cancel("closed")).toBe("Hello Kitchens, order update:\n🚫 Order rejected\n💬 Reason: Not needed");
    expect(cancel("open")).toContain("🚫 Order rejected");
    expect(cancel("approved")).toContain("🚫 Order cancelled");
    expect(statusWord({ ...order, status: "cancelled", cancelledFrom: "open" })).toBe("Rejected");
    expect(statusWord({ ...order, status: "cancelled", cancelledFrom: "open" }, "te")).toBe("తిరస్కరించబడింది");
  });
});
