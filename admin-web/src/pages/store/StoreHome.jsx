import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api.js";
import { useKitchenRefetch } from "../../kitchenScope.js";
import { Card, ErrorState, LoadingState } from "../../components/ui/index.jsx";
import { homeTiles } from "./storeHome.js";
import "./storeHome.css";

const BASE = "/procurement/collaborative-purchase-orders";
// Each list is read on its own: a page an admin has switched off (403) leaves just its tiles blank.
const SOURCES = {
  requests: () => api.get("/requests").then((res) => res.data),
  orders: () => api.get(BASE, { params: { limit: 100, view: "summary" } }).then((res) => res.data.items),
  tickets: () => api.get("/delivery-tickets", { params: { status: "open" } }).then((res) => res.data),
  transfers: () => api.get("/transfers").then((res) => res.data),
  stocks: () => api.get("/godown-stocks").then((res) => res.data),
  batches: () => api.get("/procurement/stock-batches").then((res) => res.data)
};

/* Store › Home. What needs attention for the kitchen chosen in the side menu, as tiles that open the page that
   deals with it. Under "All kitchens" a small line under each count says whose they are. Read-only. */
export const StoreHome = () => {
  const [lists, setLists] = useState(null);
  const [now, setNow] = useState(() => new Date());
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const keys = Object.keys(SOURCES);
    const results = await Promise.allSettled(keys.map((key) => SOURCES[key]()));
    if (mine !== latest.current) return;
    setLists(Object.fromEntries(keys.map((key, index) => [key, results[index].status === "fulfilled" && Array.isArray(results[index].value) ? results[index].value : null])));
    setNow(new Date());
  }, []);

  useEffect(() => { load(); }, [load]);
  useKitchenRefetch(load);

  const tiles = useMemo(() => (lists ? homeTiles(lists, now) : []), [lists, now]);
  const nothingLoaded = lists && Object.values(lists).every((value) => value === null);

  return (
    <Card>
      <div style={{ marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>Home</h3>
        <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>What needs attention, for the kitchen chosen in the side menu.</p>
      </div>
      {!lists ? <LoadingState label="Loading…" />
        : nothingLoaded ? <ErrorState message="Could not load this page." onRetry={load} />
        : (
          <ul className="sh-tiles" aria-label="Needs attention">
            {tiles.map((tile) => (
              <li key={tile.key}>
                <Link to={tile.to} className={`kg-glass kg-lift sh-tile${tile.attention && tile.count > 0 ? " sh-tile--attention" : ""}`}>
                  <span className="sh-tile__label">{tile.label}</span>
                  <strong className="sh-tile__count">{tile.count === null ? "—" : tile.count}</strong>
                  <span className="sh-tile__hint">{tile.hint}</span>
                  {tile.split && <span className="sh-tile__split">{tile.split}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
    </Card>
  );
};
