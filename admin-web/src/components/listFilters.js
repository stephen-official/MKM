// Pure rules behind the shared list toolbar (search, Filters panel, chips, Clear all, "N of M shown").
// A page names its facets (each a set of ticked values), may have plain values (like from/to dates), and a search text.
// All of it is kept in the address: ?q=rice&kitchen=a,b&from=2026-11-01 so a filtered list can be shared or reopened.

// Ticked values are joined with commas, so a comma inside a value ("Smith, John") is written as %2C and read back.
const split = (text) => String(text || "").split(",").map((part) => part.trim()).filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
const join = (values) => values.map((value) => String(value).replace(/%/g, "%25").replace(/,/g, "%2C")).join(",");

/** Reads the address into { query, multi: { name: [values] }, scalar: { name: value } }. */
export const readFilters = (params, { multi = [], scalar = [] } = {}) => ({
  query: params.get("q") || "",
  multi: Object.fromEntries(multi.map((name) => [name, split(params.get(name))])),
  scalar: Object.fromEntries(scalar.map((name) => [name, params.get(name) || ""])),
});

/** The address after a change: empty values are removed, everything else untouched (e.g. ?tab=). */
export const writeFilters = (previous, { query, multi, scalar }) => {
  const next = new URLSearchParams(previous);
  const set = (name, value) => { if (value) next.set(name, value); else next.delete(name); };
  if (query !== undefined) set("q", query.trim() ? query : "");
  Object.entries(multi || {}).forEach(([name, values]) => set(name, join(values)));
  Object.entries(scalar || {}).forEach(([name, value]) => set(name, value));
  return next;
};

export const toggleValue = (values, value) => (values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value]);

/** Options for one facet from the rows themselves: [{ value, label, count }], most common first then A to Z. */
export const facetOptions = (rows = [], valueOf, labelOf = (value) => value) => {
  const counts = new Map();
  rows.forEach((row) => {
    // A row may carry several values (an order on three kitchens): it counts once under each.
    const found = valueOf(row);
    [...new Set((Array.isArray(found) ? found : [found]).filter((value) => value !== undefined && value !== null && value !== "").map(String))]
      .forEach((value) => counts.set(value, (counts.get(value) || 0) + 1));
  });
  return [...counts].map(([value, count]) => ({ value, label: labelOf(value), count }))
    .sort((a, b) => b.count - a.count || String(a.label).localeCompare(String(b.label)));
};

/** Rows that match every facet that has something ticked (within a facet, any ticked value matches; a row may carry several values). */
export const applyMulti = (rows = [], multi = {}, valueOf = {}) => rows.filter((row) =>
  Object.entries(multi).every(([name, values]) => {
    if (!values.length) return true;
    const found = valueOf[name](row);
    return (Array.isArray(found) ? found : [found]).some((value) => values.includes(String(value)));
  }));

/** How many things are narrowing the list (not counting the search box). */
export const activeCount = (multi = {}, scalar = {}) =>
  Object.values(multi).reduce((sum, values) => sum + values.length, 0) + Object.values(scalar).filter(Boolean).length;

/**
 * Removable chips, one per ticked value and per plain value that is set. `groups` says how to word a ticked value;
 * `scalarLabels` how to word a plain one: { from: (value) => "From 1 Nov" }.
 */
export const buildChips = ({ groups = [], multi = {}, scalar = {}, scalarLabels = {} }) => [
  ...groups.flatMap((group) => (multi[group.key] || []).map((value) => ({
    key: `${group.key}:${value}`, kind: "multi", name: group.key, value,
    label: `${group.chip ? `${group.chip} ` : ""}${group.options.find((option) => option.value === value)?.label ?? value}`,
  }))),
  ...Object.entries(scalar).filter(([, value]) => value).map(([name, value]) => ({
    key: `scalar:${name}`, kind: "scalar", name, value, label: scalarLabels[name] ? scalarLabels[name](value) : `${name}: ${value}`,
  })),
];
