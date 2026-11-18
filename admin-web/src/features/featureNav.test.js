import { describe, expect, it } from "vitest";
import { buildSections, phoneTabs, disabledFeatureForPath, firstAllowedPath, isPathAllowed } from "./featureNav.js";

const all = { products: true, inventory: true, indent: true, "purchase-orders": true, "stock-distribution": true, godowns: true,
  "transfer-stock": true, requests: true, consumption: true, reports: true, "product-ledger": true, transactions: true };

describe("featureNav", () => {
  it("admins lose disabled items and never see the Executive section", () => {
    const sections = buildSections({ flags: { ...all, reports: false }, role: "admin" });
    const paths = sections.flatMap((s) => s.items.map((i) => i.path));
    expect(paths).toContain("/records");
    expect(paths).not.toContain("/executive-report");
    expect(sections.map((s) => s.title)).toEqual(["Workspace"]);
  });
  it("super-admins see everything, disabled items flagged", () => {
    const sections = buildSections({ flags: { ...all, reports: false }, role: "super_admin" });
    const reports = sections.flatMap((s) => s.items).find((i) => i.path === "/records");
    expect(reports.hiddenFromAdmins).toBe(false);
    expect(sections.map((s) => s.title)).toEqual(["Workspace", "Super admin"]);
    expect(sections.at(-1).items.map((i) => i.path)).toEqual(["/executive-report", "/administration", "/settings"]);
  });
  it("an admin's menu lists only the tabs their account may open", () => {
    const sections = buildSections({ flags: { ...all, "purchase-orders": false }, role: "admin" });
    const purchasing = sections[0].items.find((i) => i.path === "/purchasing");
    expect(purchasing.tabs.map((t) => t.slug)).toEqual(["planning"]);
  });
  it("Settings is for super-admins only", () => {
    expect(isPathAllowed("/settings", { flags: all, role: "super_admin" })).toBe(true);
    expect(isPathAllowed("/settings", { flags: all, role: "admin" })).toBe(false);
    expect(buildSections({ flags: all, role: "admin" }).flatMap((s) => s.items).some((i) => i.path === "/settings")).toBe(false);
  });
  it("empty sections are dropped", () => {
    const flags = { ...all, reports: false, consumption: false, requests: false, "product-ledger": false, "transfer-stock": false, transactions: false };
    const titles = buildSections({ flags, role: "admin" }).map((s) => s.title);
    expect(titles).toEqual(["Workspace"]);
  });
  it("route checks and first allowed path", () => {
    expect(isPathAllowed("/reports", { flags: { ...all, reports: false }, role: "admin" })).toBe(false);
    expect(isPathAllowed("/feature-visibility", { flags: all, role: "admin" })).toBe(false);
    expect(isPathAllowed("/feature-visibility", { flags: all, role: "super_admin" })).toBe(true);
    expect(disabledFeatureForPath("/reports", { flags: { ...all, reports: false }, role: "admin" })).toBe("reports");
    expect(disabledFeatureForPath("/reports", { flags: { ...all, reports: false }, role: "super_admin" })).toBe(null);
    expect(isPathAllowed("/catalog", { flags: { ...all, products: false, inventory: false, "purchase-orders": false }, role: "admin" })).toBe(false); // Suppliers is a Master data tab too
    expect(isPathAllowed("/catalog", { flags: { ...all, inventory: false }, role: "admin" })).toBe(true);
    expect(firstAllowedPath({ flags: { ...all, inventory: false }, role: "admin" })).toBe("/catalog");
    expect(firstAllowedPath({ flags: { ...all, products: false, inventory: false, "purchase-orders": false }, role: "admin" })).toBe("/purchasing");
    expect(firstAllowedPath({ flags: Object.fromEntries(Object.keys(all).map((k) => [k, false])), role: "admin" })).toBe("/no-access");
    expect(firstAllowedPath({ flags: null, role: "admin" })).toBe("/catalog");
    expect(firstAllowedPath({ flags: null, role: "super_admin" })).toBe("/home");
    expect(buildSections({ flags: null, role: "admin" }).flatMap((s) => s.items).some((item) => item.path === "/home")).toBe(false);
  });
  it("a phone keeps four fixed tabs, fewer when the account cannot open them", () => {
    expect(phoneTabs(buildSections({ flags: all, role: "admin" })).map((i) => i.path)).toEqual(["/purchasing", "/stock", "/usage", "/records"]);
    const noUsage = { ...all, requests: false, consumption: false };
    expect(phoneTabs(buildSections({ flags: noUsage, role: "admin" })).map((i) => i.path)).toEqual(["/purchasing", "/stock", "/records"]);
    expect(phoneTabs(buildSections({ flags: noUsage, role: "super_admin" })).map((i) => i.path)).toEqual(["/purchasing", "/stock", "/records"]);
  });
});
