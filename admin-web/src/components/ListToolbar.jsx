import { useEffect, useRef, useState } from "react";
import { Filter, Search, X } from "lucide-react";
import { Button } from "./ui/index.jsx";
import "./listToolbar.css";

/* The one toolbar every list carries (HungerHunt's search → Filters → chips → Clear all → Export → "N of M"):
     search      { value, onChange, label, placeholder }
     groups      [{ key, legend, options: [{ value, label, count }] }]  ticked values per group (multi)
     multi       { key: [values] } and onToggle(key, value)
     chips       removable chips (buildChips) and onRemoveChip(chip)
     activeCount how many things narrow the list; shown on the Filters button; 0 hides the button's number
     filtered    true when anything (search included) is narrowing the list: shows "Clear all"
     shown/total "N of M shown" on the right (total hidden while loading)
     panelExtra  extra fields inside the Filters panel (dates…); children go on the right (the Export button)
   State lives in the page, usually through useListFilters, so it is kept in the address. */
export function ListToolbar({ search, groups = [], multi = {}, onToggle, chips = [], onRemoveChip, activeCount = 0, filtered = false, onClearAll, onReset, shown, total, loading = false, panelExtra, children }) {
  const [open, setOpen] = useState(false);
  const panel = useRef(null);
  const hasPanel = groups.some((group) => group.options.length > 0) || Boolean(panelExtra);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => { if (!panel.current?.contains(event.target)) setOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <>
      <div className="lt-toolbar">
        <label className="ks-search lt-search">
          <Search size={18} aria-hidden="true" />
          <input type="search" aria-label={search.label} placeholder={search.placeholder} value={search.value} onChange={(event) => search.onChange(event.target.value)} />
          {search.value && <button type="button" aria-label="Clear search" onClick={() => search.onChange("")}><X size={16} /></button>}
        </label>
        {hasPanel && (
          <div className="lt-filter" ref={panel}>
            <button type="button" className={`ks-filter${activeCount ? " ks-filter--active" : ""}`} aria-expanded={open} aria-controls="lt-filter-panel" onClick={() => setOpen((value) => !value)}>
              <Filter size={14} aria-hidden="true" /> Filters {activeCount > 0 && <span>{activeCount}</span>}
            </button>
            {open && (
              <div className="lt-panel kg-glass" id="lt-filter-panel" role="dialog" aria-label="Filters">
                <div className="lt-panel__head"><strong>Filters</strong></div>
                {groups.filter((group) => group.options.length > 0).map((group) => (
                  <fieldset key={group.key} className="lt-group">
                    <legend>{group.legend}</legend>
                    {group.options.map((option) => (
                      <label key={option.value} className="lt-option">
                        <input type="checkbox" checked={(multi[group.key] || []).includes(option.value)} onChange={() => onToggle(group.key, option.value)} />
                        <span>{option.label}</span>
                        {option.count !== undefined && <b>{option.count}</b>}
                      </label>
                    ))}
                  </fieldset>
                ))}
                {panelExtra}
                <div className="lt-panel__actions">
                  <Button variant="ghost" size="sm" disabled={!activeCount} onClick={onReset || onClearAll}>Reset</Button>
                  <Button size="sm" onClick={() => setOpen(false)}>Done</Button>
                </div>
              </div>
            )}
          </div>
        )}
        {filtered && <Button variant="ghost" size="sm" onClick={onClearAll}>Clear all</Button>}
        {children}
        <span className="lt-count" aria-live="polite">{loading ? "Loading…" : total === undefined ? `${shown} shown` : `${shown} of ${total} shown`}</span>
      </div>
      {chips.length > 0 && (
        <div className="lt-chips" aria-label="Applied filters">
          {chips.map((chip) => (
            <button key={chip.key} type="button" className="kg-pill kg-pill--low lt-chip" onClick={() => onRemoveChip(chip)} aria-label={`Remove filter ${chip.label}`}>
              {chip.label} <X size={12} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
