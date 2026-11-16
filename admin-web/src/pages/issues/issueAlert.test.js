import { describe, expect, it } from "vitest";
import { daysWaiting, issueAlert } from "./issueAlert.js";

const now = new Date("2026-11-16T08:00:00Z"); // 13:30 IST on 16 Nov

describe("issue alert", () => {
  it("counts whole business days, so late evening UTC is still the Indian day", () => {
    expect(daysWaiting("2026-11-16T01:00:00Z", now)).toBe(0);
    expect(daysWaiting("2026-11-14T19:00:00Z", now)).toBe(1); // 00:30 IST on the 15th
    expect(daysWaiting("2026-11-14T08:00:00Z", now)).toBe(2);
  });
  it("is silent when nothing waits", () => {
    expect(issueAlert({ counts: { counts: { damaged_stock: 0, message: 0, equipment: 0 } }, now })).toBeNull();
    expect(issueAlert({ now })).toBeNull();
  });
  it("adds up all five kinds and names the oldest wait", () => {
    const alert = issueAlert({
      counts: { counts: { damaged_stock: 1, message: 1, equipment: 0 }, oldestWaitingAt: "2026-11-15T05:00:00Z" },
      tickets: [{ raisedAt: "2026-11-13T05:00:00Z" }], corrections: [{ createdAt: "2026-11-16T04:00:00Z" }], now,
    });
    expect(alert.waiting).toBe(4);
    expect(alert.oldestDays).toBe(3);
    expect(alert.text).toBe("4 issues are waiting for an answer, the oldest for 3 days");
  });
  it("words one issue and a same-day wait correctly", () => {
    expect(issueAlert({ counts: { counts: { damaged_stock: 0, message: 1, equipment: 0 }, oldestWaitingAt: "2026-11-16T04:00:00Z" }, now }).text).toBe("1 issue is waiting for an answer, the oldest since today");
    expect(issueAlert({ counts: { counts: { damaged_stock: 0, message: 1, equipment: 0 }, oldestWaitingAt: "2026-11-15T04:00:00Z" }, now }).text).toContain("the oldest for 1 day");
  });
  it("opens the first tab that has something waiting", () => {
    const only = (counts, extra = {}) => issueAlert({ counts: { counts: { damaged_stock: 0, message: 0, equipment: 0, ...counts }, oldestWaitingAt: "2026-11-16T04:00:00Z" }, now, ...extra }).to;
    expect(only({ equipment: 1 })).toBe("/issues/equipment");
    expect(only({ message: 1, equipment: 1 })).toBe("/issues/messages");
    expect(only({ damaged_stock: 1, message: 1 })).toBe("/issues/damaged");
    expect(only({}, { tickets: [{ raisedAt: "2026-11-16T04:00:00Z" }] })).toBe("/issues/delivery");
    expect(only({}, { corrections: [{ createdAt: "2026-11-16T04:00:00Z" }] })).toBe("/issues/corrections");
  });
});
