// Pure helpers behind the product popup. The server repeats every check (routes/productRoutes.js);
// these give instant feedback and decide which fields a role may touch.

export const ITEM_TYPES = [
  { value: "stock", label: "Stock item" },
  { value: "daily_use", label: "Daily use" }
];

/** Built-in pack names, always offered first. Anything else typed in becomes a custom pack type. */
export const PACK_TYPES = [
  { name: "Box/Carton", image: "/pack-types/box-carton.avif" },
  { name: "Bag", image: "/pack-types/bag.avif" },
  { name: "Can", image: "/pack-types/can.avif" },
  { name: "Tub", image: "/pack-types/tub.avif" },
  { name: "Packet", image: "" }
];
export const isPresetPackName = (name) => PACK_TYPES.some((type) => type.name.toLowerCase() === String(name || "").trim().toLowerCase());

/** Custom pack types always start with a capital letter ("sack" -> "Sack"); the server applies the same rule. */
export const capitalizeFirst = (text) => text.charAt(0).toUpperCase() + text.slice(1);

export const MISSING_LABELS = {
  group: "product category",
  unit: "preset unit",
  price: "price per unit",
  packs: "a pack",
  packDetails: "pack name and size",
  packPrice: "pack price",
  vegMark: "veg or non-veg mark",
  storage: "where it is stored"
};

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });

export const formatPrice = (value) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? money.format(value) : "Not set");
export const formatQty = (value) => qty.format(Number(value) || 0);

/** "Needs price per unit and pack price" for an incomplete product. */
export const missingText = (missing = []) => (missing.length ? `Needs ${missing.map((code) => MISSING_LABELS[code] || code).join(", ")}` : "");

/** "Bag (25 kg) · ₹1,450.00" per pack. */
export const packSummary = (pack, unitSymbol) => `${pack.name} (${formatQty(pack.size)} ${unitSymbol || ""}`.trimEnd() + `) · ${formatPrice(pack.price)}`;

export const newPack = () => ({ key: `new-${Math.random().toString(36).slice(2)}`, _id: null, name: "", size: "", price: "" });

const asText = (value) => (value === null || value === undefined ? "" : String(value));

export const emptyProductForm = () => ({
  name: "", nameTe: "", imageUrl: "", itemType: "stock", stockGroupId: "", unitId: "", brand: "", noBrand: false, productCode: "",
  pricePerUnit: "", defaultThreshold: "0", expiryRequired: true,
  // Food safety (FSSAI): kind must be chosen; the rest applies to food only.
  kind: "", form: "", vegMark: "", allergens: [], storage: "",
  soldInPacks: false, packs: []
});

/** Form state from a product the API returned (or a kitchen's product request when approving one). */
export const formFromProduct = (product, { units = [] } = {}) => ({
  name: product.name || "",
  nameTe: product.nameTe || "",
  imageUrl: product.imageUrl || "",
  itemType: product.itemType || "stock",
  stockGroupId: product.group?._id || "",
  // A legacy unit that is not a preset is left blank so it must be re-chosen.
  unitId: product.unit?.preset ? product.unit._id : (units.find((u) => u.symbol === product.unitSymbol)?._id || ""),
  legacyUnit: product.unit && !product.unit.preset ? product.unit.symbol : "",
  brand: product.brand || "",
  noBrand: Boolean(product.noBrand) && !product.brand,
  productCode: product.productCode || "",
  pricePerUnit: asText(product.pricePerUnit),
  defaultThreshold: asText(product.defaultThreshold ?? 0),
  expiryRequired: product.expiryRequired !== false,
  kind: product.kind || "",
  form: product.form || "",
  vegMark: product.vegMark || "",
  allergens: Array.isArray(product.allergens) ? product.allergens : [],
  storage: product.storage || "",
  soldInPacks: Boolean(product.soldInPacks),
  packs: (product.packs || []).map((pack) => ({ key: String(pack._id), _id: pack._id, name: pack.name, size: asText(pack.size), price: asText(pack.price) }))
});

/** True when any field behind the "More details" fold has something in it, so the fold opens on edit. */

const positive = (text) => {
  const value = Number(text);
  return String(text).trim() !== "" && Number.isFinite(value) && value > 0;
};

/** Field errors keyed like the server's (`packList[i].name` etc). `canPrice` = the user is a super-admin. */
export const validateProductForm = (form, { canPrice }) => {
  const errors = {};
  if (!String(form.imageUrl || "").trim()) errors.imageUrl = "Add a photo. Kitchen staff pick products by their picture.";
  if (!form.name.trim()) errors.name = "Enter a product name.";
  if (!form.stockGroupId) errors.stockGroupId = "Choose a product category.";
  if (!form.unitId) errors.unitId = "Choose a unit.";
  const threshold = Number(form.defaultThreshold);
  if (String(form.defaultThreshold).trim() === "" || !Number.isFinite(threshold) || threshold < 0) errors.defaultThreshold = "Enter zero or more.";
  // A brand, or "No brand" ticked (loose / unbranded items); the server checks the same (2026-11-17).
  if (!form.brand.trim() && !form.noBrand) errors.brand = "Enter the brand, or tick No brand.";
  if (canPrice && !positive(form.pricePerUnit)) errors.pricePerUnit = "Enter a price per unit greater than zero.";
  if (!form.kind) errors.kind = "Say whether this is food or not.";
  if (form.kind === "food") {
    if (!form.vegMark) errors.vegMark = "Choose veg, non-veg or egg.";
    if (!form.storage) errors.storage = "Say where it is kept.";
    if (form.allergens.length === 0) errors.allergens = "Tick the allergens, or None, or Not sure.";
  }
  if (form.soldInPacks) {
    if (form.packs.length === 0) errors.packs = "Choose a pack, or choose Individual.";
    const seen = new Set();
    const packList = form.packs.map((pack) => {
      const problems = {};
      const name = pack.name.trim().toLowerCase();
      if (!name) problems.name = "Name the pack.";
      else if (seen.has(name)) problems.name = "Use a different name.";
      seen.add(name);
      if (!positive(pack.size)) problems.size = "Enter the pack size.";
      if (canPrice && !positive(pack.price)) problems.price = "Enter the price of one pack.";
      return problems;
    });
    if (packList.some((problems) => Object.keys(problems).length)) errors.packList = packList;
  }
  return errors;
};

/** The request body. Prices are only sent by a super-admin, so an admin's save never trips the price rule. */
export const payloadFromForm = (form, { canPrice }) => ({
  name: form.name.trim(),
  nameTe: (form.nameTe || "").trim(),
  imageUrl: form.imageUrl,
  itemType: form.itemType,
  stockGroupId: form.stockGroupId,
  unitId: form.unitId,
  brand: form.brand.trim(),
  noBrand: !form.brand.trim() && form.noBrand,
  defaultThreshold: Number(form.defaultThreshold),
  ...(canPrice ? { pricePerUnit: Number(form.pricePerUnit) } : {}),
  // No expiry here: the server sets it from the food answers (packaged food asks the kitchen for a date; the rest do not).
  kind: form.kind,
  ...(form.kind === "food" ? { form: form.form || null, vegMark: form.vegMark, allergens: form.allergens, storage: form.storage } : {}),
  soldInPacks: form.soldInPacks,
  packs: form.soldInPacks
    ? form.packs.map((pack) => ({
      ...(pack._id ? { _id: pack._id } : {}),
      name: capitalizeFirst(pack.name.trim()),
      size: Number(pack.size),
      ...(canPrice ? { price: Number(pack.price) } : {})
    }))
    : []
});

/** Price of one unit implied by a pack, for the hint beside each pack price. */
/** The product code the server will make from a name (mkm_ + the name in lower case, other characters as "_"). Shown before a new
 *  product is saved. Keep in step with backend/src/catalog/productService.js (codeFromName); the server's code is the one kept. */
export const codeFromName = (name) => {
  const slug = String(name || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return `mkm_${slug || "product"}`;
};

export const unitPriceFromPack = (pack) => (positive(pack.size) && positive(pack.price) ? Number(pack.price) / Number(pack.size) : null);

/**
 * One Price box for a packed product (Anand, 2026-11-17): it is the price of ONE pack (the first). A change to that pack's price or
 * size returns the form patch: the pack updated and, when both are known, the price per unit worked out from them (2 decimals).
 */
export const firstPackPatch = (form, patch) => {
  const first = { ...form.packs[0], ...patch };
  const perUnit = unitPriceFromPack(first);
  return { packs: [first, ...form.packs.slice(1)], ...(perUnit !== null ? { pricePerUnit: String(Math.round(perUnit * 100) / 100) } : {}) };
};
