import { History, SlidersHorizontal } from "lucide-react";
import { Button } from "../../components/ui/index.jsx";

/* Pieces shared by the two Stock › Levels tables (one long list, and side by side) in Anand's admin look (2026-11-19):
   plain coloured status words instead of badges (colours: levels.js STATUS_TONE), and round icons with their word on hover
   instead of text buttons. */

/** A status as a plain coloured word. `tone`: blue | green | red | grey | amber. */
export function StockWord({ tone, children }) {
  return <span className={`levels-word products-status__tab--${tone}`}>{children}</span>;
}

/** Adjust (or Manage) and History as round icons. Their words open above (the table box cuts off anything below its last row). */
export function RowIcons({ name, adjustLabel, onAdjust, onHistory }) {
  return (
    <div className="row-actions levels-icons">
      {onAdjust && (
        <Button variant="ghost" className="icon-tip icon-tip--up" aria-label={`${adjustLabel} ${name}`} data-tip={adjustLabel} onClick={onAdjust}>
          <SlidersHorizontal size={16} aria-hidden="true" />
        </Button>
      )}
      <Button variant="ghost" className="icon-tip icon-tip--up" aria-label={`History of ${name}`} data-tip="History" onClick={onHistory}>
        <History size={16} aria-hidden="true" />
      </Button>
    </div>
  );
}
