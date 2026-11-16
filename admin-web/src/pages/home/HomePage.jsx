import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api.js";
import { useKitchenRefetch } from "../../kitchenScope.js";
import { Card, EmptyState, PageHeader } from "../../components/ui/index.jsx";
import { StoreHome } from "../store/StoreHome.jsx";
import { areaLabel, whenText, whoText } from "../activity/activityLog.js";
import { periodRange } from "../transactions/transactions.js";

const LATEST = 8;
const LINKS = [
  { to: "/issues", label: "Issues from kitchens" },
  { to: "/stock/levels", label: "Stock levels" },
  { to: "/purchasing", label: "Purchasing" },
  { to: "/transactions", label: "Transactions" },
  { to: "/executive-report", label: "Executive report" },
  { to: "/activity", label: "Activity log" },
];

/* Home (super admin): what needs attention (the Store Home tiles, which follow the kitchen picked in the side menu), the
   latest changes from the Activity log, and quick links. It adds no numbers of its own. */
export function HomePage() {
  const [rows, setRows] = useState(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let ignore = false;
    api.get("/activity", { params: periodRange("week") })
      .then(({ data }) => { if (!ignore) setRows((data?.data || []).slice(0, LATEST)); })
      .catch(() => { if (!ignore) setRows([]); });
    return () => { ignore = true; };
  }, [reloads]);
  useKitchenRefetch(() => setReloads((n) => n + 1));

  return (
    <div className="exp-page">
      <PageHeader title="Overview" subtitle="What needs you, and what changed lately." />
      <StoreHome />
      <Card>
        <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>Latest changes</h3>
        {rows === null ? <p className="page-subtitle">Loading…</p>
          : rows.length === 0 ? <EmptyState title="Nothing changed this week">Changes made by anyone appear here.</EmptyState>
          : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
              {rows.map((row) => (
                <li key={row.id} style={{ display: "grid", gap: 2 }}>
                  <span>{row.summary}</span>
                  <small style={{ color: "var(--muted)" }}>{whoText(row)} · {areaLabel(row.area)}{row.kitchen?.name ? ` · ${row.kitchen.name}` : ""} · {whenText(row)}</small>
                </li>
              ))}
            </ul>
          )}
        <p style={{ margin: "12px 0 0" }}><Link to="/activity">See the whole activity log</Link></p>
      </Card>
      <Card>
        <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>Quick links</h3>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {LINKS.map((link) => <Link key={link.to} className="btn btn--ghost btn--sm" to={link.to}>{link.label}</Link>)}
        </div>
      </Card>
    </div>
  );
}
