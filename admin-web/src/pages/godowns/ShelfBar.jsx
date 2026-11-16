import { shelfTone } from "./expiring.js";

/** How much of a batch's shelf life is used up: a bar that fills green, then amber, then red (full and red once expired). */
export function ShelfBar({ percent }) {
  if (percent === null || percent === undefined) return null;
  const tone = shelfTone(percent);
  const text = percent >= 100 ? "Shelf life used up" : `${percent}% of shelf life used`;
  return (
    <div className={`shelf-bar shelf-bar--${tone}`} role="img" aria-label={text} title={text}>
      <span className="shelf-bar__track"><span className="shelf-bar__fill" style={{ width: `${Math.min(100, percent)}%` }} /></span>
      <small>{percent >= 100 ? "100%+" : `${percent}%`}</small>
    </div>
  );
}
