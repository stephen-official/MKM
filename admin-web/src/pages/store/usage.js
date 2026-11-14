// Pure helpers for recording usage, or a "no usage" day, for a kitchen (Store › History). Mirrors what the server checks
// (POST /consumptions, POST /usage-days/none) so the form says what is wrong before anything is sent.
import { addDays } from "../../businessTime.js";

/** Only the last 30 days can be marked "no usage" (the server's LOOKBACK_DAYS). */
export const NO_USAGE_LOOKBACK_DAYS = 30;
export const NO_USAGE_REASONS = Object.freeze([
  { key: "closed", label: "Closed" },
  { key: "holiday", label: "Holiday" },
  { key: "other", label: "Other" }
]);

const number = (value) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; };
export const isQuantityText = (text) => /^\d*(\.\d{0,3})?$/.test(text);
const nameOf = (row) => row?.stockItemId?.name || "This item";
const unitOf = (row) => row?.stockItemId?.unitId?.symbol || "";

/** Stock rows with something left, A–Z. A row with nothing left cannot be used. */
export const usableRows = (rows = []) => rows
  .filter((row) => number(row.qtyBaseUnit) > 0)
  .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));

/** The lines to send: every row given a quantity above zero. */
export const usageLines = (rows = [], quantities = {}) => rows
  .filter((row) => number(quantities[row._id]) > 0)
  .map((row) => ({ stockRecordId: row._id, qtyBaseUnit: number(quantities[row._id]) }));

/** What stops the usage from being recorded, in plain words. Empty when it is ready. */
export const usageProblems = (rows = [], quantities = {}, date = "", today = "") => {
  const problems = [];
  if (!date) problems.push("Choose the day");
  else if (today && date > today) problems.push("That day has not happened yet");
  const lines = usageLines(rows, quantities);
  if (lines.length === 0) problems.push("Enter an amount for at least one item");
  rows.forEach((row) => {
    if (number(quantities[row._id]) > number(row.qtyBaseUnit)) problems.push(`${nameOf(row)}: only ${number(row.qtyBaseUnit).toLocaleString("en-IN", { maximumFractionDigits: 3 })} ${unitOf(row)} in stock`.trim());
  });
  return problems;
};

/** The body for POST /consumptions. An admin names the kitchen in the body (a kitchen user's own kitchen is implied). */
export const usagePayload = (kitchenId, date, rows, quantities) => ({ godownId: kitchenId, date, items: usageLines(rows, quantities) });

/** What stops a "no usage" mark: a day in the last 30, a reason, and a note when the reason is "Other". */
export const noUsageProblems = ({ date, reason, note }, today) => {
  const problems = [];
  if (!date) problems.push("Choose the day");
  else if (date > today) problems.push("That day has not happened yet");
  else if (date < addDays(today, -(NO_USAGE_LOOKBACK_DAYS - 1))) problems.push(`Only the last ${NO_USAGE_LOOKBACK_DAYS} days can be marked`);
  if (!reason) problems.push("Choose a reason");
  if (reason === "other" && !String(note || "").trim()) problems.push("Say what happened");
  return problems;
};
export const noUsagePayload = ({ date, reason, note }) => ({ date, reason, note: String(note || "").trim() });
