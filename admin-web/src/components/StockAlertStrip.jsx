import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { TriangleAlert } from "lucide-react";
import { api } from "../api.js";
import { ALL_KITCHENS, useSelectedKitchen } from "../kitchenScope.js";
import { FILTERS, alertItems, levelCounts, pivotLevels } from "../pages/godowns/levels.js";
import { soonestExpiry } from "../pages/store/storeStock.js";

const REFRESH_MS = 5 * 60_000;

/* A slim strip under the header on every admin page (super admin): how many items are out, expired, low or about to
   expire for the kitchen chosen in the side menu, each linking to that filter on Stock Levels. It reads the same two
   lists as Stock Levels (the server narrows them to the chosen kitchen) and counts them the same way (products under All kitchens, as that page does). It hides when
   nothing needs attention, on Stock Levels itself, and quietly when the lists cannot be loaded. It reloads when the
   kitchen or the page changes, and every five minutes. */
export function StockAlertStrip() {
  const { pathname } = useLocation();
  const { kitchen } = useSelectedKitchen();
  const [items, setItems] = useState([]);
  const onLevels = pathname.startsWith("/stock/levels") || pathname.startsWith("/godowns");

  useEffect(() => {
    if (onLevels) return undefined;
    let current = true;
    const load = () => Promise.all([api.get("/godown-stocks"), api.get("/procurement/stock-batches")])
      .then(([stocks, batches]) => {
        if (!current) return;
        const rows = Array.isArray(stocks.data) ? stocks.data : [];
        const expiry = soonestExpiry(Array.isArray(batches.data) ? batches.data : []);
        // Under All kitchens Stock Levels counts products (one row each, kitchens side by side); for one kitchen it counts its rows.
        const counts = kitchen === ALL_KITCHENS
          ? Object.fromEntries(FILTERS.map((key) => [key, pivotLevels(rows, { filter: key, expiry }).length]))
          : levelCounts(rows, expiry);
        setItems(alertItems(counts));
      })
      .catch(() => { if (current) setItems([]); });
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { current = false; clearInterval(timer); };
  }, [kitchen, pathname, onLevels]);

  if (onLevels || items.length === 0) return null;
  return (
    <nav className="alert-strip" aria-label="Stock alerts">
      <TriangleAlert size={16} aria-hidden="true" />
      {items.map((item) => (
        <Link key={item.key} to={item.to} className={`alert-strip__item alert-strip__item--${item.key}`}>
          <strong>{item.count}</strong> {item.label}
        </Link>
      ))}
    </nav>
  );
}
