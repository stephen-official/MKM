import { describe, expect, it } from "vitest";
import { missingHints } from "./statusWords.js";
import { KITCHEN_WORDS, ORDER_EXPORT_WORDS, PURCHASING_WORDS } from "../pages/purchasing/purchasing.js";
import { REQUEST_TABS, STATUS_TABS } from "../pages/products/productFilters.js";
import { STATUS_WORDS as SUPPLIER_WORDS } from "../pages/suppliers/suppliers.js";
import { STATUS_WORDS as STOCK_WORDS } from "../pages/godowns/levels.js";

// Every status-word row in the admin console. When a page gets a new row of words, add its list here (Anand, 2026-11-20).
const LISTS = {
  "Products": STATUS_TABS,
  "Product requests": REQUEST_TABS,
  "Suppliers": SUPPLIER_WORDS,
  "Purchasing › Planning": PURCHASING_WORDS.planning,
  "Purchasing › Orders": PURCHASING_WORDS.orders,
  "Purchasing › Distribution": PURCHASING_WORDS.distribution,
  "Planning order popup › kitchens": KITCHEN_WORDS,
  "Order popup › Export": ORDER_EXPORT_WORDS,
  "Stock levels": STOCK_WORDS,
};

describe("status words", () => {
  it.each(Object.entries(LISTS))("%s: every word has a hover explanation", (_name, words) => {
    expect(words.length).toBeGreaterThan(0);
    expect(missingHints(words)).toEqual([]);
  });
  it("names the words that are missing one", () => {
    expect(missingHints([{ label: "All", hint: "Everything" }, { label: "Low", hint: "  " }, { value: "out" }])).toEqual(["Low", "out"]);
  });
});
