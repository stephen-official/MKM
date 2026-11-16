/* The Transactions page minus React: periods, tabs, filters, sorting and the export rows. Rows are what
   GET /api/transactions returns, one per usage record, purchase or transfer. Modelled on HungerHunt's
   admin Transactions page (utils/transactions.js). */

export const TABS = Object.freeze([
  { value: "all", label: "All transactions" },
  { value: "usage", label: "Usage" },
  { value: "purchase", label: "Purchases" },
  { value: "transfer", label: "Transfers" },
]);

export const KIND_LABELS = Object.freeze({ usage: "Usage", purchase: "Purchase", transfer: "Transfer" });

export const SOURCE_LABELS = Object.freeze({
  direct: "Recorded by the kitchen",
  request: "From an approved request",
  migrated_daily_usage: "Moved from the old usage log",
  shared_order: "Shared order",
  old_buying_list: "Old buying list",
});

export const inTab = (row, tab) => tab === "all" || row.kind === tab;

/* --- periods (business days in Kolkata) --- */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export const PERIODS = Object.freeze([
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "year", label: "Last 12 months" },
  { value: "custom", label: "Custom" },
]);

export const todayIST = (now = new Date()) => isoDay(now.getTime() + IST_OFFSET_MS);

/** Week starts Monday (the kitchens' week); month and week are to-date; "Last 12 months" is the 366 days the server allows. */
export const periodRange = (key, now = new Date()) => {
  const shifted = now.getTime() + IST_OFFSET_MS;
  const day = (offset) => isoDay(shifted + offset * DAY_MS);
  const weekday = (new Date(shifted).getUTCDay() + 6) % 7; // Monday = 0
  switch (key) {
    case "yesterday": return { from: day(-1), to: day(-1) };
    case "week": return { from: day(-weekday), to: day(0) };
    case "month": return { from: `${day(0).slice(0, 8)}01`, to: day(0) };
    case "year": return { from: day(-365), to: day(0) };
    default: return { from: day(0), to: day(0) };
  }
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const spell = (date, withYear) => {
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ""}`;
};

/** "14 Nov 2026", or "1 Nov – 14 Nov 2026". */
export const rangeLabel = ({ from, to } = {}) => {
  if (!from || !to) return "";
  if (from === to) return spell(from, true);
  return `${spell(from, from.slice(0, 4) !== to.slice(0, 4))} – ${spell(to, true)}`;
};

export const rangeProblem = ({ from, to } = {}) => {
  if (!from || !to) return "Choose both dates.";
  if (to < from) return "The end date is before the start date.";
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
  if (days > 366) return "Choose at most a year at a time.";
  return null;
};

/* --- filters: one set per tab, so narrowing Usage does not follow you to Transfers --- */

export const emptyFilters = () => ({ kitchens: [], statuses: [], people: [], sources: [], min: "", max: "" });

export const activeFilterCount = (filters) =>
  ["kitchens", "statuses", "people", "sources"].filter((key) => filters[key].length).length
  + (filters.min !== "" || filters.max !== "" ? 1 : 0);

const tally = (values) => {
  const counts = new Map();
  for (const value of values) if (value) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => String(a.value).localeCompare(String(b.value)));
};

/** What the Filters panel offers on a tab: only values that tab's rows carry, each with how many rows have it. */
export const filterOptions = (rows, tab) => {
  const mine = rows.filter((row) => inTab(row, tab));
  const statusLabel = new Map(mine.map((row) => [row.status, row.statusLabel]));
  return {
    kitchens: tally(mine.flatMap((row) => row.kitchens.map((k) => k.name))),
    statuses: tally(mine.map((row) => row.status)).map((option) => ({ ...option, label: statusLabel.get(option.value) || option.value })),
    people: tally(mine.map((row) => row.by)),
    sources: tally(mine.map((row) => row.source)).map((option) => ({ ...option, label: SOURCE_LABELS[option.value] || option.value })),
  };
};

const asNumber = (value) => (value === "" || value == null ? null : Number(value));

/* Search matches what a person has in front of them: a reference, kitchen, product, person, supplier or note.
   Not amounts: "250" would match every ₹250 and every reference with 250 in it. */
const haystack = (row) => [
  row.reference, row.by, row.acceptedBy, row.supplier, row.invoiceNo, row.note, row.statusLabel,
  ...row.kitchens.map((k) => k.name), ...row.items.map((line) => line.name),
].filter(Boolean).join(" ").toLowerCase();

export const filterRows = (rows, { tab = "all", query = "", filters = emptyFilters() } = {}) => {
  const needle = query.trim().toLowerCase();
  const min = asNumber(filters.min);
  const max = asNumber(filters.max);
  return rows.filter((row) =>
    inTab(row, tab)
    && (!filters.kitchens.length || row.kitchens.some((k) => filters.kitchens.includes(k.name)))
    && (!filters.statuses.length || filters.statuses.includes(row.status))
    && (!filters.people.length || filters.people.includes(row.by))
    && (!filters.sources.length || filters.sources.includes(row.source))
    && (min === null || Number.isNaN(min) || (row.value ?? -Infinity) >= min)
    && (max === null || Number.isNaN(max) || (row.value != null && row.value <= max))
    && (!needle || haystack(row).includes(needle)));
};

/* --- sorting --- */

const text = (value) => String(value ?? "").toLowerCase();
const COLUMN_VALUE = {
  at: (row) => row.at,
  kind: (row) => text(KIND_LABELS[row.kind]),
  kitchen: (row) => text(row.kitchens.map((k) => k.name).join(", ")),
  items: (row) => row.itemCount,
  status: (row) => text(row.statusLabel),
  value: (row) => (row.value == null ? Number.NEGATIVE_INFINITY : row.value),
  reference: (row) => text(row.reference),
  by: (row) => text(row.by),
};
const compare = (a, b) => (typeof a === "number" && typeof b === "number" ? a - b : a < b ? -1 : a > b ? 1 : 0);

export const sortRows = (rows, { key = "at", direction = "desc" } = {}) => {
  const value = COLUMN_VALUE[key] || COLUMN_VALUE.at;
  const sign = direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => sign * compare(value(a), value(b)) || compare(b.at, a.at) || compare(a.id, b.id));
};

/** A new column sorts ascending, again flips it; time starts newest-first because that is how the page opens. */
export const nextSort = (current, key) =>
  current.key === key ? { key, direction: current.direction === "asc" ? "desc" : "asc" } : { key, direction: key === "at" ? "desc" : "asc" };

/* --- tiles: they describe what is on screen, so filters narrow them too --- */

export const totalsOf = (rows) => {
  let value = 0;
  let unvalued = 0;
  const products = new Set();
  const kitchens = new Set();
  for (const row of rows) {
    if (row.value == null) unvalued += 1; else value += row.value;
    for (const line of row.items) products.add(line.productId || line.name);
    for (const k of row.kitchens) kitchens.add(k.name);
  }
  return { records: rows.length, value: Math.round(value * 100) / 100, unvalued, products: products.size, kitchens: kitchens.size };
};

/* --- export: one sheet row per item line, with the record's details repeated so the file sorts and filters --- */

export const EXPORT_HEADER = ["Date", "Time", "Type", "Reference", "Kitchen(s)", "Status", "Recorded by", "Supplier", "Product", "Line kitchen", "Quantity", "Unit", "Pack", "Line value (₹)", "Record value (₹)", "Note"];

export const exportRows = (rows, { timeOf, dateOf }) => rows.flatMap((row) => {
  const head = [
    dateOf(row.at), timeOf(row.at), KIND_LABELS[row.kind] || row.kind, row.reference,
    row.kind === "transfer" && row.from && row.to ? `${row.from.name} → ${row.to.name}` : row.kitchens.map((k) => k.name).join(", "),
    row.statusLabel, row.by || "", row.supplier || "",
  ];
  const lines = row.items.length ? row.items : [null];
  return lines.map((line) => [
    ...head,
    line?.name || "", line?.kitchen || "", line ? line.qty : "", line?.unit || "", line?.pack || "",
    line?.value ?? "", row.value ?? "", row.note || "",
  ]);
});

/** The export's columns, one per EXPORT_HEADER cell; Quantity is a number, the two values are money. Shared by Transactions and Export. */
const NUMBER_COLUMNS = { Quantity: "number", "Line value (₹)": "money", "Record value (₹)": "money" };
export const exportColumns = () => EXPORT_HEADER.map((label, index) => ({ label, value: (cells) => cells[index], type: NUMBER_COLUMNS[label] }));
