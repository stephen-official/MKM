import test from "node:test";
import assert from "node:assert/strict";
import { canTellOffice, officeMessage, sentLine, waLink } from "./whatsapp.js";

test("waLink: digits only, message encoded", () => {
  assert.equal(waLink("+919876543210", "Hello there"), "https://wa.me/919876543210?text=Hello%20there");
  assert.equal(waLink("", "x"), "https://wa.me/?text=x");
});

test("officeMessage: kitchen, issue number and reason, then what was written", () => {
  const issue = { number: 12, kind: "message", category: "Question", note: "When does the rice arrive?" };
  // Anand's wording (K01, 2026-11-21), English and Telugu.
  assert.equal(officeMessage({ kitchen: "Junior Kitchen", issue }), "Hello, Junior Kitchen here:\n📝 Sent a message in the app\n• #12: Question\n💬 When does the rice arrive?");
  assert.equal(officeMessage({ kitchen: "Junior Kitchen", issue }, "te"), "హలో, Junior Kitchen నుండి:\n📝 యాప్‌లో మెసేజ్ పంపాను\n• #12: Question\n💬 When does the rice arrive?");
  const repair = { number: 3, kind: "equipment", category: "Fridge or freezer", equipmentName: "Walk-in fridge", note: "" };
  assert.equal(officeMessage({ kitchen: "Main Kitchen", issue: repair }), "Hello, Main Kitchen here:\n📝 Sent a repair request in the app\n• #3: Fridge or freezer · Walk-in fridge");
  const long = officeMessage({ kitchen: "K", issue: { ...issue, note: "x".repeat(400) } });
  assert.ok(long.endsWith("…"));
  assert.ok(long.length < 400);
});

test("sentLine: says who sent it and when, only once recorded", () => {
  assert.equal(sentLine(null), "");
  assert.equal(sentLine({ by: "Asha", at: "2026-11-14T10:10:00Z" }), "Sent ✓ by Asha · 14 Nov");
});

test("canTellOffice: only until the office has answered", () => {
  assert.equal(canTellOffice({ status: "open" }), true);
  assert.equal(canTellOffice({ status: "acknowledged" }), true);
  assert.equal(canTellOffice({ status: "resolved" }), false);
});
