// Pure helper behind the issue alert strip: how many issues wait on the office across all five kinds, how long the oldest
// has waited, and which Issues tab to open first.
import { todayInBusinessTz } from "../../businessTime.js";

/** The tabs in the order the strip checks them; `key` is where the count comes from. */
export const ISSUE_TABS = Object.freeze([
  { key: "delivery", slug: "delivery" },
  { key: "damaged_stock", slug: "damaged" },
  { key: "message", slug: "messages" },
  { key: "equipment", slug: "equipment" },
  { key: "corrections", slug: "corrections" },
]);

const DAY_MS = 86_400_000;
const utcOf = (key) => { const [y, m, d] = key.split("-").map(Number); return Date.UTC(y, m - 1, d); };

/** Whole business days (Asia/Kolkata) from an instant to now: 0 for today. */
export const daysWaiting = (iso, now = new Date()) => Math.max(0, Math.round((utcOf(todayInBusinessTz(now)) - utcOf(todayInBusinessTz(new Date(iso)))) / DAY_MS));

const earliest = (dates) => dates.filter(Boolean).map((value) => new Date(value)).filter((date) => !Number.isNaN(date.getTime())).sort((a, b) => a - b)[0] || null;

/**
 * `counts` is GET /api/issues/counts ({ counts: { damaged_stock, message, equipment }, oldestWaitingAt }); `tickets` the open
 * delivery problems and `corrections` the pending corrections (arrays, each with raisedAt / createdAt). Returns null when
 * nothing waits, else { waiting, oldestDays, to, text }.
 */
export const issueAlert = ({ counts, tickets = [], corrections = [], now = new Date() } = {}) => {
  const per = {
    delivery: tickets.length,
    damaged_stock: counts?.counts?.damaged_stock || 0,
    message: counts?.counts?.message || 0,
    equipment: counts?.counts?.equipment || 0,
    corrections: corrections.length,
  };
  const waiting = Object.values(per).reduce((sum, n) => sum + n, 0);
  if (waiting === 0) return null;
  const oldest = earliest([counts?.oldestWaitingAt, ...tickets.map((t) => t.raisedAt), ...corrections.map((c) => c.createdAt)]);
  const oldestDays = oldest ? daysWaiting(oldest, now) : 0;
  const first = ISSUE_TABS.find((tab) => per[tab.key] > 0);
  const age = oldestDays === 0 ? "the oldest since today" : `the oldest for ${oldestDays} ${oldestDays === 1 ? "day" : "days"}`;
  return { waiting, oldestDays, to: `/issues/${first.slug}`, text: `${waiting} ${waiting === 1 ? "issue is" : "issues are"} waiting for an answer, ${age}` };
};
