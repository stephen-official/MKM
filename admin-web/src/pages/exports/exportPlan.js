// Pure helpers behind the Export page: which Transactions rows go in the file, and the plain sentence that says so.
// The rows are what GET /api/transactions returns; the page, the preview and the file all use the same selected rows.

/** What can be included. A purchase is either a shared order or an old buying-list order. */
export const TYPES = Object.freeze([
  { key: "usage", label: "Usage", detail: "What kitchens used", match: (row) => row.kind === "usage" },
  { key: "purchase", label: "Purchases", detail: "Shared orders", match: (row) => row.kind === "purchase" && row.source !== "old_buying_list" },
  { key: "old", label: "Old buying list", detail: "Orders from before shared ordering", match: (row) => row.kind === "purchase" && row.source === "old_buying_list" },
  { key: "transfer", label: "Transfers", detail: "Stock moved between kitchens", match: (row) => row.kind === "transfer" },
]);
export const ALL_TYPE_KEYS = TYPES.map((type) => type.key);

/** How many rows each type has, for the numbers beside the ticks. */
export const typeCounts = (rows = []) => Object.fromEntries(TYPES.map((type) => [type.key, rows.filter(type.match).length]));

/** The kitchens that appear on these rows, A to Z: [{ id, name }]. */
export const kitchensIn = (rows = []) => {
  const seen = new Map();
  rows.forEach((row) => row.kitchens.forEach((kitchen) => { if (!seen.has(kitchen.id)) seen.set(kitchen.id, kitchen); }));
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/**
 * The rows that go in the file: the ticked types, for the ticked kitchens. With every kitchen ticked nothing is trimmed.
 * With some ticked, a row is kept when any ticked kitchen is on it, and a shared order keeps only the ticked kitchens' lines.
 */
export const selectRows = (rows = [], { types, kitchenIds, allKitchens }) => {
  const matchers = TYPES.filter((type) => types.has(type.key));
  const kept = rows.filter((row) => matchers.some((type) => type.match(row)));
  if (allKitchens) return kept;
  const names = new Set(kitchensIn(rows).filter((kitchen) => kitchenIds.has(kitchen.id)).map((kitchen) => kitchen.name));
  return kept
    .filter((row) => row.kitchens.some((kitchen) => kitchenIds.has(kitchen.id)))
    .map((row) => {
      if (row.kind !== "purchase") return row;
      return { ...row, kitchens: row.kitchens.filter((kitchen) => kitchenIds.has(kitchen.id)), items: row.items.filter((line) => !line.kitchen || names.has(line.kitchen)) };
    });
};

/** Records, item lines and the money that was recorded, for the preview tiles. */
export const planTotals = (rows = []) => ({
  records: rows.length,
  lines: rows.reduce((sum, row) => sum + Math.max(1, row.items.length), 0),
  value: Math.round(rows.reduce((sum, row) => sum + (Number(row.value) || 0), 0) * 100) / 100,
});

/** One plain sentence saying exactly what the file will hold. */
export const planSentence = ({ format, typeCount, typeTotal, kitchenCount, kitchenTotal, period, records, lines }) => {
  const kind = format === "pdf" ? "PDF" : "Excel workbook (.xlsx)";
  const what = typeCount === typeTotal ? "all record types" : `${typeCount} of ${typeTotal} record types`;
  const who = kitchenCount === kitchenTotal ? "all kitchens" : `${kitchenCount} of ${kitchenTotal} kitchens`;
  return `${kind} of ${what}, for ${who}, ${period}. ${records} ${records === 1 ? "record" : "records"}, ${lines} ${lines === 1 ? "line" : "lines"}.`;
};
