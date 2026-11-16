import { useCallback, useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { activeCount, readFilters, toggleValue, writeFilters } from "./listFilters.js";

/** A list's search, ticked filters and plain filters (dates…), kept in the address (?q=&kitchen=a,b&from=…). */
export function useListFilters({ multi = [], scalar = [] } = {}) {
  const [params, setParams] = useSearchParams();
  const multiKey = multi.join(",");
  const scalarKey = scalar.join(",");
  const state = useMemo(() => readFilters(params, { multi, scalar }), [params, multiKey, scalarKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const update = useCallback((patch) => setParams((previous) => writeFilters(previous, patch), { replace: true }), [setParams]);

  const setQuery = useCallback((query) => update({ query }), [update]);
  const toggle = useCallback((name, value) => update({ multi: { [name]: toggleValue(state.multi[name] || [], value) } }), [update, state.multi]);
  const setScalar = useCallback((name, value) => update({ scalar: { [name]: value } }), [update]);
  // Drops every ticked value but keeps the search and plain values (a different view has different options).
  const resetMulti = useCallback(() => update({ multi: Object.fromEntries(multi.map((name) => [name, []])) }), [update, multiKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const clearAll = useCallback(() => update({
    query: "",
    multi: Object.fromEntries(multi.map((name) => [name, []])),
    scalar: Object.fromEntries(scalar.map((name) => [name, ""])),
  }), [update, multiKey, scalarKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const removeChip = useCallback((chip) => {
    if (chip.kind === "multi") update({ multi: { [chip.name]: (state.multi[chip.name] || []).filter((value) => value !== chip.value) } });
    else update({ scalar: { [chip.name]: "" } });
  }, [update, state.multi]);

  const count = activeCount(state.multi, state.scalar);
  return { ...state, setQuery, toggle, setScalar, resetMulti, clearAll, removeChip, activeCount: count, filtered: count > 0 || Boolean(state.query.trim()) };
}

/**
 * ?focus=<id> from a link (a Kitchens card, an alert): once the rows are on screen, the matching row scrolls into view and
 * glows for a few seconds. Put `focusRow(id)` on each row; it returns { "data-focus-id", className? } to spread.
 */
export function useFocusRow(ready) {
  const [params] = useSearchParams();
  const focusId = params.get("focus") || "";
  useEffect(() => {
    if (!focusId || !ready) return undefined;
    const row = document.querySelector(`[data-focus-id="${CSS.escape(focusId)}"]`);
    if (!row) return undefined;
    // Set on the element itself (React does not manage this attribute), so nothing re-renders.
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.dataset.focused = "true";
    const timer = setTimeout(() => { delete row.dataset.focused; }, 4000);
    return () => { clearTimeout(timer); delete row.dataset.focused; };
  }, [focusId, ready]);
  const focusRow = useCallback((id) => ({ "data-focus-id": String(id) }), []);
  return { focusId, focusRow };
}
