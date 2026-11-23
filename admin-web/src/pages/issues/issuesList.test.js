import { describe, expect, it } from "vitest";
import { actionWords, canAcknowledge, kitchenMessage, sentStep, sentText, whatsappLabel, whatsappStage, canAnswer, exportColumns, filterIssues, itemsText, lookedAtText, metaOf, statusLabel, titleOf, waitingCount } from "./issuesList.js";

const issue = (status, extra = {}) => ({ number: 7, kind: "message", category: "Question", status, raisedBy: "Cook Asha", kitchen: { name: "Main Kitchen" }, createdAt: "2026-11-14T10:10:00Z", ...extra });

describe("issues list", () => {
  it("names the statuses per kind", () => {
    expect(["open", "acknowledged", "resolved"].map((s) => statusLabel("message", s))).toEqual(["New", "Being looked at", "Answered"]);
    expect(["open", "acknowledged", "resolved"].map((s) => statusLabel("equipment", s))).toEqual(["Open", "In progress", "Completed"]);
  });
  it("lets an open issue be picked up and any waiting one be answered, never a finished one", () => {
    expect([canAcknowledge(issue("open")), canAcknowledge(issue("acknowledged")), canAcknowledge(issue("resolved"))]).toEqual([true, false, false]);
    expect([canAnswer(issue("open")), canAnswer(issue("acknowledged")), canAnswer(issue("resolved"))]).toEqual([true, true, false]);
  });
  it("filters to what needs handling and counts it", () => {
    const list = [issue("open"), issue("acknowledged"), issue("resolved")];
    expect(filterIssues(list, "all").length).toBe(3);
    expect(filterIssues(list, "waiting").length).toBe(2);
    expect(waitingCount(list)).toBe(2);
  });
  it("titles a repair with its equipment and writes the meta line", () => {
    expect(titleOf(issue("open", { kind: "equipment", category: "Fridge or freezer", equipmentName: "Walk-in fridge" }))).toBe("Fridge or freezer · Walk-in fridge");
    expect(titleOf(issue("open"))).toBe("Question");
    expect(metaOf(issue("open"))).toBe("Issue #7 · Cook Asha · Main Kitchen · 14/11/2026, 15:40 IST");
  });
  it("lists damaged items and who picked it up", () => {
    expect(itemsText({ items: [{ name: "Rice", unit: "kg", qtyBaseUnit: 2 }, { name: "Dal", unit: "", qtyBaseUnit: 1.5 }] })).toBe("Rice 2 kg, Dal 1.5");
    expect(lookedAtText(issue("acknowledged", { acknowledged: { by: "Anand", at: "2026-11-14T11:00:00Z" } }))).toBe("Picked up by Anand · 14/11/2026, 16:30 IST");
    expect(lookedAtText(issue("open"))).toBe("");
  });
  it("uses a repair's own button words", () => {
    expect(actionWords("equipment").answer).toBe("Complete the repair");
    expect(actionWords("message").answer).toBe("Answer and close");
  });
  it("adds the kind's own export columns", () => {
    expect(exportColumns("equipment").map((c) => c.label)).toContain("Equipment");
    expect(exportColumns("damaged_stock").map((c) => c.label)).toContain("Items");
    expect(exportColumns("message").map((c) => c.label)).not.toContain("Items");
  });
  it("picks the WhatsApp stage and says who sent it", () => {
    const sent = { officeRaised: { by: "Anand", at: "2026-11-14T11:00:00Z" }, officeAnswered: null, kitchenRaised: null };
    expect(whatsappStage(issue("open"))).toBe("raised");
    expect(whatsappStage(issue("resolved"))).toBe("answered");
    expect(sentStep(issue("open", { sent }))).toEqual(sent.officeRaised);
    expect(sentStep(issue("resolved", { sent }))).toBeNull();
    expect(sentStep(issue("open"))).toBeNull();
    expect(sentText(sent.officeRaised)).toBe("Sent ✓ by Anand · 14/11/2026, 16:30 IST");
    expect(whatsappLabel(issue("open"))).toBe("WhatsApp the kitchen");
    expect(whatsappLabel(issue("resolved"))).toBe("WhatsApp the answer");
  });
  it("writes the message: seen first, then the exact answer", () => {
    // Anand's wording (A21, A22; 2026-11-21), English and Telugu.
    expect(kitchenMessage(issue("open"))).toBe("Hello Cook Asha, office here:\n👀 We've seen your message\n• #7: Question\nWe'll look into it.");
    expect(kitchenMessage(issue("acknowledged"))).toContain("We're on it.");
    expect(kitchenMessage(issue("resolved", { answer: { text: "It arrives Monday.", by: "Anand" } }))).toBe("Hello Cook Asha, about your message:\n• #7: Question\n💬 It arrives Monday.");
    expect(kitchenMessage(issue("open", { kind: "equipment", category: "Fridge or freezer", equipmentName: "Walk-in fridge" }))).toContain("your repair request\n• #7: Fridge or freezer · Walk-in fridge");
    expect(kitchenMessage(issue("open", { kind: "equipment" }), "te")).toContain("👀 మీ రిపేర్ రిక్వెస్ట్ చూశాం");
    expect(kitchenMessage(issue("acknowledged"), "te").split("\n").pop()).toBe("దీని మీద పని చేస్తున్నాం.");
  });
});
