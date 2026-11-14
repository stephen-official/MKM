import { describe, expect, it, vi } from "vitest";

const makeStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
};
const load = async (initial) => {
  vi.stubGlobal("localStorage", makeStorage(initial));
  vi.resetModules();
  return import("./kitchenPrompt.js");
};

describe("which kitchen is a job for", () => {
  it("uses the kitchen chosen in the side menu without asking", async () => {
    const prompt = await load({ adminKitchen: "k1" });
    const ask = vi.fn(() => Promise.resolve("k9"));
    prompt.registerKitchenPrompt(ask);
    expect(await prompt.kitchenForJob()).toBe("k1");
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks while every kitchen is shown, and passes the answer on", async () => {
    const prompt = await load({});
    prompt.registerKitchenPrompt(() => Promise.resolve("k2"));
    expect(await prompt.kitchenForJob()).toBe("k2");
  });

  it("does nothing when the person backs out, or when nobody is there to ask", async () => {
    const prompt = await load({});
    expect(await prompt.kitchenForJob()).toBeNull();
    prompt.registerKitchenPrompt(() => Promise.resolve(null));
    expect(await prompt.kitchenForJob()).toBeNull();
  });
});
