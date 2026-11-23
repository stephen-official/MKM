import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api.js";
import { Tabs } from "./ui/index.jsx";
import { useFeatureFlags } from "../features/FeatureFlagsContext.js";
import { ACTIONS_CHANGED } from "../pages/purchasing/purchasing.js";

/* A tab may carry a count (navItems `pendingCount`): a list path whose pending rows are counted, or { path, count }
   where `count(data)` reads the number. `countFor: "super_admin"` fetches it for super-admins only. The count is
   re-read on every route change so it follows approvals made on the page.
   A tab may also carry a red dot (navItems `actionDot`: { path, show(data) }, Anand 2026-11-21) when something there needs the
   admin. Each address is read once however many tabs use it, and again whenever a page sends the ACTIONS_CHANGED event. */
const countSource = (tab) => (typeof tab.pendingCount === "string" ? { path: tab.pendingCount, count: (data) => (Array.isArray(data) ? data : []).filter((row) => row.status === "pending").length } : tab.pendingCount);
const countKey = (tab) => (tab.pendingCount ? countSource(tab).path : "");
const usePendingCounts = (tabs, pathname, isSuperAdmin) => {
  const [counts, setCounts] = useState({});
  const [dots, setDots] = useState({});
  const [nudge, setNudge] = useState(0);
  const counted = tabs.filter((tab) => tab.pendingCount && (tab.countFor !== "super_admin" || isSuperAdmin));
  const dotted = tabs.filter((tab) => tab.actionDot);
  const sources = [...counted.map(countKey), ...dotted.map((tab) => `${tab.slug}:${tab.actionDot.path}`)].join(",");
  useEffect(() => {
    const again = () => setNudge((value) => value + 1);
    window.addEventListener(ACTIONS_CHANGED, again);
    return () => window.removeEventListener(ACTIONS_CHANGED, again);
  }, []);
  useEffect(() => {
    if (!sources) return undefined;
    let cancelled = false;
    const paths = [...new Set([...counted.map((tab) => countSource(tab).path), ...dotted.map((tab) => tab.actionDot.path)])];
    Promise.all(paths.map((path) => api.get(path).then(({ data }) => [path, data]).catch(() => [path, null]))).then((entries) => {
      if (cancelled) return;
      const data = Object.fromEntries(entries);
      setCounts(Object.fromEntries(counted.map((tab) => { const { path, count } = countSource(tab); return [path, data[path] == null ? 0 : count(data[path]) || 0]; })));
      setDots(Object.fromEntries(dotted.map((tab) => [tab.slug, data[tab.actionDot.path] != null && Boolean(tab.actionDot.show(data[tab.actionDot.path]))])));
    });
    return () => { cancelled = true; };
  }, [sources, pathname, nudge]); // eslint-disable-line react-hooks/exhaustive-deps
  return { counts, dots };
};

export function WorkspacePage({ workspace, routeMap }) {
  const { isEnabled, isSuperAdmin } = useFeatureFlags();
  const location = useLocation();
  const navigate = useNavigate();
  const tabs = workspace.tabs.filter((tab) => isSuperAdmin || !tab.feature || isEnabled(tab.feature));
  const slug = location.pathname.slice(workspace.path.length).split("/").filter(Boolean)[0];
  const active = tabs.find((tab) => tab.slug === slug);
  const { counts, dots } = usePendingCounts(tabs, location.pathname, isSuperAdmin);

  if (!tabs.length) return <Navigate to="/no-access" replace />;
  if (!active) return <Navigate to={`${workspace.path}/${tabs[0].slug}`} replace />;

  return (
    <section className={`workflow-workspace${workspace.tabsRight ? " workflow-workspace--tabs-right" : ""}`} aria-label={`${workspace.label} workspace`}>
      <div className={`workflow-workspace__nav${workspace.tabsRight ? " workflow-workspace__nav--right" : ""}`}>
        <strong>{workspace.label}</strong>
        <Tabs
          label={`${workspace.label} sections`}
          items={tabs.map((tab) => ({ value: tab.slug, label: tab.label, count: tab.pendingCount && counts[countKey(tab)] ? counts[countKey(tab)] : undefined, dot: Boolean(dots[tab.slug]) }))}
          value={active.slug}
          onChange={(next) => navigate(`${workspace.path}/${next}`)}
        />
      </div>
      <div className="workflow-workspace__page">{routeMap[active.route]}</div>
    </section>
  );
}
