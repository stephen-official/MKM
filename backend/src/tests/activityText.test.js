import assert from "node:assert/strict";
import { test } from "node:test";
import { featureAuditSummary, orderEventSummary, productChangeSummary, transferSummary, userAuditSummary } from "../modules/activity/activityText.js";

test("a product edit names what changed, with the price before and after", () => {
  assert.equal(productChangeSummary({ name: "Rice", pricePerUnit: 50, brand: "A" }, { name: "Rice", pricePerUnit: 55.5, brand: "A" }), "Changed the price of Rice from ₹50 to ₹55.5");
  assert.equal(productChangeSummary({ name: "Rice", brand: "A" }, { name: "Basmati Rice", brand: "B" }), "Changed the name, the brand of Basmati Rice");
  assert.equal(productChangeSummary({ name: "Rice", pricePerUnit: 50 }, { name: "Rice", pricePerUnit: 50 }), "Saved Rice with no visible change");
  assert.equal(productChangeSummary({ name: "Rice", unitId: "a" }, { name: "Rice", unitId: "a" }), "Saved Rice with no visible change");
});

test("user changes read as one sentence per thing that changed", () => {
  const base = { name: "Meena", email: "m@x.in", phone: "", role: "admin", godownId: null, active: true };
  assert.equal(userAuditSummary({ action: "create", after: base }, "Meena"), "Created the account for Meena (admin)");
  assert.equal(userAuditSummary({ action: "update", before: base, after: { ...base, active: false } }, "Meena"), "Switched Meena off");
  assert.equal(userAuditSummary({ action: "update", before: base, after: { ...base, role: "super_admin", name: "Meena K" } }, "Meena K"), "Changed Meena K's role from admin to super admin. Changed Meena K's details");
  assert.equal(userAuditSummary({ action: "view-password" }, "Asha"), "Viewed Asha's password");
  assert.equal(userAuditSummary({ action: "send-reset" }, "Asha"), "Sent Asha a password link");
});

test("feature switches say what went on and off, and for whom", () => {
  const row = { scope: "kitchen", targetId: "k1", changes: [{ key: "reports", next: false }, { key: "transactions", next: true }, { key: "godowns", next: null }] };
  assert.equal(featureAuditSummary(row, "Junior Kitchen"), "Switched on transactions, switched off reports, reset godowns for Junior Kitchen");
  assert.equal(featureAuditSummary({ scope: "global", changes: [{ key: "reports", next: false }] }), "Switched off reports for everyone");
});

test("order and transfer events are sentences", () => {
  assert.equal(orderEventSummary({ action: "rejected", kitchen: "Junior", note: "Still in stock" }, "PO-7"), "Rejected Junior's items on PO-7: Still in stock");
  assert.equal(orderEventSummary({ action: "status_changed", toStatus: "cancelled", note: "Supplier closed" }, "PO-7"), "Cancelled PO-7: Supplier closed");
  assert.equal(orderEventSummary({ action: "completed", note: "1 line not delivered" }, "PO-7"), "Marked PO-7 complete (1 line not delivered)");
  assert.equal(transferSummary("posted", "Main", "Junior", 1), "Sent a transfer of 1 item from Main to Junior");
  assert.equal(transferSummary("accepted", "Main", "Junior", 3), "Junior accepted 3 items from Main");
});
