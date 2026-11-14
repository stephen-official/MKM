import { beforeEach, describe, expect, it, vi } from "vitest";

const makeStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
};
const load = async (initial) => {
  vi.stubGlobal("localStorage", makeStorage(initial));
  vi.resetModules();
  return import("./kitchenScope.js");
};

describe("kitchenScope", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("starts on all kitchens and remembers a pick", async () => {
    const scope = await load();
    expect(scope.getSelectedKitchen()).toBe("all");
    scope.setSelectedKitchen("k1");
    expect(scope.getSelectedKitchen()).toBe("k1");
    scope.setSelectedKitchen("all");
    expect(scope.getSelectedKitchen()).toBe("all");
  });

  it("tells listeners only when the kitchen really changes", async () => {
    const scope = await load();
    const seen = vi.fn();
    vi.stubGlobal("window", { dispatchEvent: seen, addEventListener: vi.fn() });
    scope.setSelectedKitchen("all");
    expect(seen).not.toHaveBeenCalled();
    scope.setSelectedKitchen("k1");
    scope.setSelectedKitchen("k1");
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("sends the header for a super admin only", async () => {
    expect((await load({ userRole: "super_admin", adminKitchen: "k1" })).kitchenHeaders()).toEqual({ "X-Kitchen-Id": "k1" });
    expect((await load({ userRole: "super_admin" })).kitchenHeaders()).toEqual({ "X-Kitchen-Id": "all" });
    expect((await load({ userRole: "admin", adminKitchen: "k1" })).kitchenHeaders()).toEqual({});
    expect((await load({})).kitchenHeaders()).toEqual({});
  });

  it("sign-out and an unknown kitchen both go back to all kitchens", async () => {
    const scope = await load({ adminKitchen: "k1" });
    scope.clearSelectedKitchen();
    expect(scope.getSelectedKitchen()).toBe("all");
    scope.setSelectedKitchen("k2");
    scope.handleUnknownKitchen();
    expect(scope.getSelectedKitchen()).toBe("all");
  });

  it("names the kitchen for a job on the call itself, whatever the view-as pick is", async () => {
    const scope = await load({ userRole: "super_admin", adminKitchen: "k1" });
    expect(scope.actAs("k2")).toEqual({ headers: { "X-Act-As-Kitchen": "k2" } });
  });
});
