import { describe, expect, it } from "vitest";
import { ALL_TYPE_KEYS, kitchensIn, planSentence, planTotals, selectRows, typeCounts } from "./exportPlan.js";

const K = { main: { id: "m", name: "Main" }, junior: { id: "j", name: "Junior" } };
const rows = [
  { kind: "usage", kitchens: [K.main], items: [{ name: "Rice" }], value: 48 },
  { kind: "usage", kitchens: [K.junior], items: [{ name: "Rice" }, { name: "Dal" }], value: 30 },
  { kind: "transfer", kitchens: [K.main, K.junior], items: [{ name: "Dal" }], value: null },
  { kind: "purchase", source: "shared_order", kitchens: [K.main, K.junior], items: [{ name: "Oil", kitchen: "Main" }, { name: "Oil", kitchen: "Junior" }], value: 100 },
  { kind: "purchase", source: "old_buying_list", kitchens: [], items: [], value: 5 },
];
const all = { types: new Set(ALL_TYPE_KEYS), kitchenIds: new Set(), allKitchens: true };

describe("export plan", () => {
  it("counts each type and lists the kitchens A to Z", () => {
    expect(typeCounts(rows)).toEqual({ usage: 2, purchase: 1, old: 1, transfer: 1 });
    expect(kitchensIn(rows).map((k) => k.name)).toEqual(["Junior", "Main"]);
  });
  it("keeps only the ticked types", () => {
    expect(selectRows(rows, { ...all, types: new Set(["usage"]) }).length).toBe(2);
    expect(selectRows(rows, { ...all, types: new Set() }).length).toBe(0);
    expect(selectRows(rows, all).length).toBe(5);
  });
  it("with some kitchens ticked, keeps rows that touch them and trims a shared order to their lines", () => {
    const picked = selectRows(rows, { types: new Set(ALL_TYPE_KEYS), kitchenIds: new Set(["m"]), allKitchens: false });
    expect(picked.map((r) => r.kind)).toEqual(["usage", "transfer", "purchase"]);
    const purchase = picked.find((r) => r.kind === "purchase");
    expect(purchase.items).toEqual([{ name: "Oil", kitchen: "Main" }]);
    expect(purchase.kitchens).toEqual([K.main]);
  });
  it("totals records, lines (a row with no lines counts one) and recorded money", () => {
    expect(planTotals(rows)).toEqual({ records: 5, lines: 1 + 2 + 1 + 2 + 1, value: 183 });
  });
  it("says what the file holds in one sentence", () => {
    expect(planSentence({ format: "xlsx", typeCount: 4, typeTotal: 4, kitchenCount: 2, kitchenTotal: 2, period: "1 Nov – 16 Nov 2026", records: 5, lines: 7 }))
      .toBe("Excel workbook (.xlsx) of all record types, for all kitchens, 1 Nov – 16 Nov 2026. 5 records, 7 lines.");
    expect(planSentence({ format: "pdf", typeCount: 1, typeTotal: 4, kitchenCount: 1, kitchenTotal: 3, period: "today", records: 1, lines: 1 }))
      .toBe("PDF of 1 of 4 record types, for 1 of 3 kitchens, today. 1 record, 1 line.");
  });
});
