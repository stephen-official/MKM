import { useEffect, useRef, useState } from "react";
import { Check, Filter, RotateCcw } from "lucide-react";
import { Button } from "./ui/index.jsx";
import "./listToolbar.css";
import "./statusWords.css";
import { missingHints } from "./statusWords.js";

/* The heading row Anand chose for admin lists (2026-11-17): coloured, underlined status words with counts, then a Filters
   button. Moved from Products on 2026-11-18 so Purchasing uses the same pieces. */

// A hint box is up to 260px wide (less on a phone). On hover or focus it slides left just enough to stay 16px inside the window,
// so it is never cut off, whichever word it belongs to.
const placeHint = (event) => {
  const button = event.currentTarget;
  const width = Math.min(260, window.innerWidth - 32);
  const left = button.getBoundingClientRect().left;
  const shift = Math.max(16 - left, Math.min(0, window.innerWidth - 16 - (left + width)));
  button.style.setProperty("--hint-x", `${Math.round(shift)}px`);
};

/** `tabs` [{ value, label, tone: blue|green|red|grey|amber, count, hint? }]; `children` (a FilterButton) sits after the words.
    `hint`: a sentence explaining the word, shown in a small box on hover or keyboard focus (Anand, 2026-11-20). */
// While developing, a word list without hints is reported once per row (the test catches lists it knows about).
const warned = new Set();
const checkHints = (label, tabs) => {
  if (!import.meta.env.DEV || warned.has(label)) return;
  const missing = missingHints(tabs);
  if (!missing.length) return;
  warned.add(label);
  console.warn(`StatusWords "${label}": every word needs a hint (shown on hover). Missing: ${missing.join(", ")}`);
};

export function StatusWords({ label, tabs, value, onChange, children }) {
  checkHints(label, tabs);
  return (
    <div className="products-status" role="group" aria-label={label}>
      {tabs.map((tab) => (
        <button type="button" key={tab.value} aria-pressed={value === tab.value} onClick={() => onChange(tab.value)}
          className={`products-status__tab products-status__tab--${tab.tone}${tab.hint ? " products-status__tab--hint" : ""}`}
          {...(tab.hint ? { "data-hint": tab.hint, "aria-description": tab.hint, onMouseEnter: placeHint, onFocus: placeHint } : {})}>
          {tab.label}<span>{tab.count ?? "–"}</span>
        </button>
      ))}
      {children}
    </div>
  );
}

/* Filters: a button that opens a panel of round ticks; ticks apply at once. `boxes` [{ value, label }], `ticked` the ticked
   values, `counts` per value, `resetTo` the values Reset ticks, `custom` (ticks that match no status word) shows how many are
   ticked on the button. Optional (Stock levels, 2026-11-20): `extra` more controls under the ticks (dates), `extraActive` how many
   of them are set (added to the button's number), `onReset` what Reset also clears. */
export function FilterButton({ ticked, counts, custom, onChange, boxes, resetTo, heading, extra = null, extraActive = 0, onReset }) {
  const [open, setOpen] = useState(false);
  const panel = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    // A date picker's calendar opens at page level (outside the panel); picking a day in it must not close the panel.
    const onPointer = (event) => { if (!panel.current?.contains(event.target) && !event.target.closest?.(".react-datepicker, .react-datepicker-popper")) setOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const shown = (custom ? ticked.length : 0) + extraActive;
  const toggle = (value) => onChange(ticked.includes(value) ? ticked.filter((box) => box !== value) : [...ticked, value]);

  return (
    <div className="lt-filter products-filter" ref={panel}>
      <button type="button" className={`products-status__tab products-status__tab--blue${custom || extraActive ? " products-filter--custom" : ""}`} aria-expanded={open} aria-controls="products-filter-panel" onClick={() => setOpen((value) => !value)}>
        <Filter size={14} aria-hidden="true" /> Filters{(custom || extraActive > 0) && <span>{shown}</span>}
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
          {extra}
          <div className="lt-panel__actions">
            {/* Icons; the word shows above on hover or focus (the panel scrolls, so a label below would be cut off). */}
            <Button variant="ghost" className="icon-tip icon-tip--up products-filter__icon" aria-label="Reset" data-tip="Reset" onClick={() => { onChange([...resetTo]); onReset?.(); }}><RotateCcw size={16} aria-hidden="true" /></Button>
            <Button variant="ghost" className="icon-tip icon-tip--up products-filter__icon products-filter__done" aria-label="Done" data-tip="Done" onClick={() => setOpen(false)}><Check size={18} aria-hidden="true" /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
