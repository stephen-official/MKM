// Products › Filters popup (Anand, 2026-11-17). Each box says which products to show; a product shows when ANY of its kinds is
// ticked (one with no price and no photo stays while either box is ticked). The status tabs are ready-made sets of boxes.

export const FILTER_BOXES = Object.freeze([
  { value: "price", label: "No price" },
  { value: "photo", label: "No photo" },
  { value: "fssai", label: "No FSSAI details" },
  { value: "other", label: "Other missing details" },
  { value: "nothing", label: "Nothing missing" },
  { value: "archived", label: "Archived" }
]);

// The status words over the list (Anand, 2026-11-17): plain words with a coloured underline when picked, each a ready-made set of
// the Filters boxes. "Available" = nothing missing; "Incomplete" = anything missing (kitchens still use products that only miss a
// photo or FSSAI facts). Every word has a `hint` shown on hover (2026-11-20; components/statusWords.test.js checks it).
export const STATUS_TABS = Object.freeze([
  { value: "all", label: "All", tone: "blue", hint: "Every product in the catalog, except archived ones." },
  { value: "complete", label: "Available", tone: "green", hint: "Nothing missing: price, photo and FSSAI details are all filled in." },
  { value: "unfinished", label: "Incomplete", tone: "red", hint: "Something is missing: a price, photo, FSSAI details or another detail. Open the product to fill it in." },
  { value: "archived", label: "Archived", tone: "grey", hint: "Taken out of daily use. Kitchens no longer see it; you can restore it at any time." }
]);
// Product requests: the same words (Anand, 2026-11-17). Waiting is amber (needs a decision).
export const REQUEST_TABS = Object.freeze([
  { value: "pending", label: "Waiting", tone: "amber", hint: "A kitchen asked for a product that is not in the catalog. Create it, link it to one that is, or reject it." },
  { value: "approved", label: "Approved", tone: "green", hint: "Requests you accepted: the product was created or linked, and the kitchen can use it." },
  { value: "rejected", label: "Rejected", tone: "red", hint: "Requests you turned down. The kitchen sees the reason you gave." },
  { value: "all", label: "All", tone: "blue", hint: "Every request, whatever was decided." }
]);

const PROBLEMS = ["price", "photo", "fssai", "other"];
export const TAB_BOXES = Object.freeze({
  all: FILTER_BOXES.map((box) => box.value),
  complete: ["nothing"],
  unfinished: PROBLEMS,
  archived: ["archived"]
});

const PRICE_CODES = ["price", "packPrice"];
// The server also lists a food product's missing veg mark and storage under `missing`; they are FSSAI facts, not "other".
const FSSAI_CODES = ["vegMark", "storage"];

/** The boxes one product falls under: "archived" alone, its problems, or "nothing" when complete. */
export const kindsOf = (product) => {
  if (product.archived) return ["archived"];
  const missing = product.missing || [];
  const kinds = [
    missing.some((code) => PRICE_CODES.includes(code)) && "price",
    !product.imageUrl && "photo",
    product.fssaiMissing && "fssai",
    missing.some((code) => !PRICE_CODES.includes(code) && !FSSAI_CODES.includes(code)) && "other"
  ].filter(Boolean);
  return kinds.length ? kinds : ["nothing"];
};

export const matchesBoxes = (product, ticked) => kindsOf(product).some((kind) => ticked.includes(kind));

/** How many products fall under each box (a product with two problems counts under both). */
export const boxCounts = (products = []) => {
  const counts = Object.fromEntries(FILTER_BOXES.map((box) => [box.value, 0]));
  products.forEach((product) => kindsOf(product).forEach((kind) => { counts[kind] += 1; }));
  return counts;
};

// The ticks live in the address (?show=price,photo) so a filtered list survives a refresh and can be shared. All boxes ticked
// leaves the address clean; none ticked is ?show=none. Unknown words are ignored.
const ALL = FILTER_BOXES.map((box) => box.value);
export const ticksFromParam = (value) => {
  if (value === null || value === undefined) return [...ALL];
  if (value === "none") return [];
  const wanted = String(value).split(",");
  const ticks = ALL.filter((box) => wanted.includes(box));
  return ticks.length ? ticks : [...ALL];
};
export const paramFromTicks = (ticked) => {
  if (ticked.length === 0) return "none";
  if (ALL.every((box) => ticked.includes(box))) return null;
  return ALL.filter((box) => ticked.includes(box)).join(",");
};

/** The tab whose set of boxes is exactly the ticked ones, or "" for a mix of your own. */
export const tabFor = (ticked) => Object.keys(TAB_BOXES).find((tab) => TAB_BOXES[tab].length === ticked.length && TAB_BOXES[tab].every((box) => ticked.includes(box))) || "";
