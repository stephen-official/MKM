import { describe, expect, it } from "vitest";
import { areaLabel, matchesSearch, whoText } from "./activityLog.js";

describe("activity log helpers", () => {
  it("says who did it, and for whom when a super admin acted for a kitchen", () => {
    expect(whoText({ who: { name: "Anand", role: "super_admin" } })).toBe("Anand · super admin");
    expect(whoText({ who: { name: "Anand", role: "super_admin", actingFor: "Junior Kitchen" } })).toBe("Anand · super admin (for Junior Kitchen)");
    expect(whoText({ who: { name: "System", role: "" } })).toBe("System");
    expect(whoText({})).toBe("System");
  });
  it("words the areas and finds a line by what was done, who, kitchen or area", () => {
    expect(areaLabel("features")).toBe("Feature switches");
    expect(areaLabel("mystery")).toBe("mystery");
    const row = { summary: "Set the low-stock level of Rice at Main Kitchen to 3", area: "stock", who: { name: "Anand" }, kitchen: { name: "Main Kitchen" } };
    expect(matchesSearch(row, "")).toBe(true);
    expect(matchesSearch(row, "RICE")).toBe(true);
    expect(matchesSearch(row, "anand")).toBe(true);
    expect(matchesSearch(row, "stock")).toBe(true);
    expect(matchesSearch(row, "dal")).toBe(false);
  });
});
