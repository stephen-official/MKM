import { useEffect, useRef, useState } from "react";
import { Check, Filter, RotateCcw } from "lucide-react";
import { Button } from "../../components/ui/index.jsx";
import { FILTER_BOXES, TAB_BOXES } from "./productFilters.js";
import "../../components/listToolbar.css";

/* Products › Filters: a button after the status tabs that opens a panel of boxes (No price, No photo…). The ticks apply at once;
   they start as the open tab's set. `custom` (ticks that match no tab) shows how many are ticked on the button. Same look as the
   Filters panel on the other lists (ListToolbar). */
/* `boxes` [{ value, label }], `resetTo` (the values Reset ticks) and `heading` default to the Products boxes; Product requests passes its
   kitchens instead (Anand, 2026-11-17). */
export function ProductFilterButton({ ticked, counts, custom, onChange, boxes = FILTER_BOXES, resetTo = TAB_BOXES.all, heading = "Show products with" }) {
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
