import test from "node:test";
import assert from "node:assert/strict";
import { CATEGORIES, MAX_LINES, addLine, emptyIssue, issueErrors, issuePayload, issueStatus, removeLine, stockChoices } from "./issues.js";

const ready = (extra = {}) => ({ ...emptyIssue("message"), category: "Question", note: "When does the rice order arrive?", ...extra });

test("issueStatus: the kitchen's words, and a repair reads differently", () => {
  assert.deepEqual(issueStatus("message", "open"), { label: "Waiting for the office", tone: "soon" });
  assert.equal(issueStatus("message", "acknowledged").label, "Being looked at");
  assert.equal(issueStatus("message", "resolved").label, "Answered");
  assert.equal(issueStatus("equipment", "acknowledged").label, "In progress");
  assert.equal(issueStatus("equipment", "resolved").label, "Completed");
});

test("issueErrors: needs a kind, a listed reason and a real note", () => {
  assert.equal(issueErrors(emptyIssue()).kind, "Choose what this is about.");
  assert.equal(issueErrors(ready({ category: "" })).category, "Choose a reason.");
  assert.equal(issueErrors(ready({ category: "Spoiled" })).category, "Choose a reason."); // a damaged-stock reason on a message
  assert.match(issueErrors(ready({ note: "short" })).note, /at least 10/);
  assert.match(issueErrors(ready({ note: "x".repeat(1001) })).note, /under 1000/);
  assert.deepEqual(issueErrors(ready()), {});
});

test("issueErrors: a repair names the equipment; damaged items need an amount", () => {
  const repair = { ...emptyIssue("equipment"), category: "Fridge or freezer", note: "It stopped cooling this morning." };
  assert.equal(issueErrors(repair).equipmentName, "Say which equipment it is.");
  assert.deepEqual(issueErrors({ ...repair, equipmentName: "Walk-in fridge" }), {});
  const damaged = { ...emptyIssue("damaged_stock"), category: "Spoiled", note: "Two sacks got wet last night.", lines: [{ stockItemId: "a", qty: "0" }] };
  assert.equal(issueErrors(damaged).lines, "Each item needs an amount above zero.");
  assert.deepEqual(issueErrors({ ...damaged, lines: [{ stockItemId: "a", qty: "2" }] }), {});
});

test("issuePayload: only what belongs to the kind", () => {
  assert.deepEqual(issuePayload(ready({ note: "  When does it arrive?  " })), { kind: "message", category: "Question", note: "When does it arrive?" });
  assert.deepEqual(issuePayload({ ...emptyIssue("equipment"), category: "Gas or stove", equipmentName: " Stove 2 ", note: "The flame is yellow and weak.", photoUrl: "/uploads/issues/a.jpg" }),
    { kind: "equipment", category: "Gas or stove", note: "The flame is yellow and weak.", photoUrl: "/uploads/issues/a.jpg", equipmentName: "Stove 2" });
  assert.deepEqual(issuePayload({ ...emptyIssue("damaged_stock"), category: "Spoiled", note: "Two sacks got wet last night.", lines: [{ stockItemId: "a", name: "Rice", unit: "kg", qty: "2" }] }).items, [{ stockItemId: "a", qtyBaseUnit: 2 }]);
});

test("stockChoices and the item list: one per product, A to Z, no repeats, a cap", () => {
  const choices = stockChoices([{ stockItemId: { _id: "2", name: "Rice", unitId: { symbol: "kg" } } }, { stockItemId: { _id: "1", name: "Dal", unitId: { symbol: "kg" } } }, { stockItemId: { _id: "2", name: "Rice" } }, {}]);
  assert.deepEqual(choices.map((c) => c.name), ["Dal", "Rice"]);
  let lines = addLine([], choices[0]);
  assert.equal(lines[0].qty, "1");
  assert.equal(addLine(lines, choices[0]).length, 1);
  assert.equal(removeLine(lines, "1").length, 0);
  let many = [];
  for (let i = 0; i < MAX_LINES + 3; i += 1) many = addLine(many, { id: String(i), name: `Item ${i}`, unit: "" });
  assert.equal(many.length, MAX_LINES);
});

test("every kind has its reasons, matching the server's lists", () => {
  assert.equal(CATEGORIES.damaged_stock.length, 5);
  assert.equal(CATEGORIES.message.length, 4);
  assert.equal(CATEGORIES.equipment.length, 6);
});
