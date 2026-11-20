import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";

/* Stock › Levels search (Anand, 2026-11-20): the usual search box, plus a panel under it while it is in use. Empty, the panel
   suggests kitchens, the biggest categories and products that need attention; while typing, matching kitchens, categories and
   products. Tapping a suggestion puts it in the box. `groups` comes from levels.js searchSuggestions. */
export function StockSearch({ value, onChange, groups, placeholder }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => { if (!box.current?.contains(event.target)) setOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const pick = (text) => { onChange(text); setOpen(false); };

  return (
    <div className="stock-search" ref={box}>
      <label className="ks-search">
        <Search size={16} aria-hidden="true" />
        <input type="search" aria-label="Search product, category or kitchen" placeholder={placeholder} value={value} autoComplete="off"
          aria-expanded={open && groups.length > 0} aria-controls="stock-search-suggestions"
          onFocus={() => setOpen(true)} onChange={(e) => { onChange(e.target.value); setOpen(true); }} />
        {value && <button type="button" aria-label="Clear search" onClick={() => { onChange(""); setOpen(true); }}><X size={16} aria-hidden="true" /></button>}
      </label>
      {open && groups.length > 0 && (
        <div className="stock-search__panel" id="stock-search-suggestions" role="group" aria-label={value.trim() ? "Matches" : "Popular searches"}>
          {groups.map((group) => (
            <div key={group.key} className="stock-search__group">
              <span className="stock-search__label">{group.label}</span>
              <div className="stock-search__values">
                {group.values.map((text) => (
                  <button key={text} type="button" className={`stock-search__value stock-search__value--${group.key}`} onClick={() => pick(text)}>{text}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
