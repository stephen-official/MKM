import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { MessageSquareWarning } from "lucide-react";
import { api } from "../api.js";
import { useSelectedKitchen } from "../kitchenScope.js";
import { issueAlert } from "../pages/issues/issueAlert.js";

const REFRESH_MS = 5 * 60_000;

/* A strip under the header on every admin page (super admin): how many issues are waiting for an answer, across delivery
   problems, damaged stock, messages, equipment repairs and corrections, and how long the oldest has waited. It links to the
   first Issues tab with something waiting. Not dismissable: it goes away only when everything is answered. The server narrows
   every list to the kitchen chosen in the side menu. It hides on the Issues pages themselves and quietly when a list cannot
   be loaded; it reloads when the kitchen or the page changes, and every five minutes. */
export function IssueAlertStrip() {
  const { pathname } = useLocation();
  const { kitchen } = useSelectedKitchen();
  const [alert, setAlert] = useState(null);
  const onIssues = pathname.startsWith("/issues");

  useEffect(() => {
    if (onIssues) return undefined;
    let current = true;
    const load = () => Promise.allSettled([
      api.get("/issues/counts"),
      api.get("/delivery-tickets", { params: { status: "open" } }),
      api.get("/usage-corrections", { params: { status: "pending" } }),
    ]).then(([counts, tickets, corrections]) => {
      if (!current) return;
      const rows = (result) => (result.status === "fulfilled" && Array.isArray(result.value.data) ? result.value.data : []);
      setAlert(issueAlert({ counts: counts.status === "fulfilled" ? counts.value.data : null, tickets: rows(tickets), corrections: rows(corrections) }));
    });
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { current = false; clearInterval(timer); };
  }, [kitchen, pathname, onIssues]);

  if (onIssues || !alert) return null;
  return (
    <nav className="alert-strip alert-strip--issues" aria-label="Issues waiting for an answer">
      <MessageSquareWarning size={16} aria-hidden="true" />
      <span>{alert.text}.</span>
      <Link to={alert.to} className="alert-strip__item"><strong>Read and reply</strong></Link>
    </nav>
  );
}
