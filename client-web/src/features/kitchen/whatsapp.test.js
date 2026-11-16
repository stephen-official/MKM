import test from "node:test";
import assert from "node:assert/strict";
import { canTellOffice, officeMessage, sentLine, waLink } from "./whatsapp.js";

test("waLink: digits only, message encoded", () => {
  assert.equal(waLink("+919876543210", "Hello there"), "https://wa.me/919876543210?text=Hello%20there");
  assert.equal(waLink("", "x"), "https://wa.me/?text=x");
});

test("officeMessage: kitchen, issue number and reason, then what was written", () => {
  const issue = { number: 12, kind: "message", category: "Question", note: "When does the rice arrive?" };
  assert.equal(officeMessage({ kitchen: "Junior Kitchen", issue }), "Hello, this is Junior Kitchen. I sent a message in the MKM app (Issue #12: Question). When does the rice arrive?");
  const repair = { number: 3, kind: "equipment", category: "Fridge or freezer", equipmentName: "Walk-in fridge", note: "It stopped cooling." };
  assert.match(officeMessage({ kitchen: "Main Kitchen", issue: repair }), /repair request in the MKM app \(Issue #3: Fridge or freezer · Walk-in fridge\)/);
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
