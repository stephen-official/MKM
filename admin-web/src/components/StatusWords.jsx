import { useEffect, useRef, useState } from "react";
import { Check, Filter, RotateCcw } from "lucide-react";
import { Button } from "./ui/index.jsx";
import "./listToolbar.css";
import "./statusWords.css";

/* The heading row Anand chose for admin lists (2026-11-17): coloured, underlined status words with counts, then a Filters
   button. Moved from Products on 2026-11-18 so Purchasing uses the same pieces. */

/** `tabs` [{ value, label, tone: blue|green|red|grey|amber, count }]; `children` (a FilterButton) sits after the words. */
export function StatusWords({ label, tabs, value, onChange, children }) {
  return (
    <div className="products-status" role="group" aria-label={label}>
      {tabs.map((tab) => (
        <button type="button" key={tab.value} aria-pressed={value === tab.value} className={`products-status__tab products-status__tab--${tab.tone}`} onClick={() => onChange(tab.value)}>
          {tab.label}<span>{tab.count ?? "–"}</span>
        </button>
      ))}
      {children}
    </div>
  );
}

/* Filters: a button that opens a panel of round ticks; ticks apply at once. `boxes` [{ value, label }], `ticked` the ticked
   values, `counts` per value, `resetTo` the values Reset ticks, `custom` (ticks that match no status word) shows how many are
   ticked on the button. */
export function FilterButton({ ticked, counts, custom, onChange, boxes, resetTo, heading }) {
  const [open, setOpen] = useState(false);
  const panel = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => { if (!panel.current?.contains(event.target)) setOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const toggle = (value) => onChange(ticked.includes(value) ? ticked.filter((box) => box !== value) : [...ticked, value]);

  return (
    <div className="lt-filter products-filter" ref={panel}>
      <button type="button" className={`products-status__tab products-status__tab--blue${custom ? " products-filter--custom" : ""}`} aria-expanded={open} aria-controls="products-filter-panel" onClick={() => setOpen((value) => !value)}>
        <Filter size={14} aria-hidden="true" /> Filters{custom && <span>{ticked.length}</span>}
      </button>
      {open && (
        <div className="lt-panel kg-glass" id="products-filter-panel" role="dialog" aria-label="Filters">
          <div className="lt-panel__head"><strong>{heading}</strong></div>
          <fieldset className="lt-group">
            <legend className="sr-only">{heading}</legend>
            {boxes.map((box) => (
              <label key={box.value} className="lt-option">
                <input type="checkbox" checked={ticked.includes(box.value)} onChange={() => toggle(box.value)} />
                <span>{box.label}</span>
                <b>{counts[box.value] ?? 0}</b>
              </label>
            ))}
          </fieldset>
          <div className="lt-panel__actions">
            {/* Icons; the word shows above on hover or focus (the panel scrolls, so a label below would be cut off). */}
            <Button variant="ghost" className="icon-tip icon-tip--up products-filter__icon" aria-label="Reset" data-tip="Reset" onClick={() => onChange([...resetTo])}><RotateCcw size={16} aria-hidden="true" /></Button>
            <Button variant="ghost" className="icon-tip icon-tip--up products-filter__icon products-filter__done" aria-label="Done" data-tip="Done" onClick={() => setOpen(false)}><Check size={18} aria-hidden="true" /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
