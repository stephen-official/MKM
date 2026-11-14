import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { registerKitchenPrompt } from "../kitchenPrompt.js";
import { Button, Modal } from "./ui/index.jsx";

/* "Which kitchen is this for?", asked when a job for one kitchen is started while every kitchen is shown
   (HungerHunt's SchoolRequiredPrompt). Mounted once, in the layout. A second ask while one is open replaces it, and
   backing out resolves null so the job does nothing. One button per kitchen; the central store is listed too. */
export function KitchenRequiredPrompt() {
  const [open, setOpen] = useState(false);
  const [kitchens, setKitchens] = useState(null);
  const answer = useRef(null);

  const settle = (kitchenId) => {
    answer.current?.(kitchenId);
    answer.current = null;
    setOpen(false);
  };

  useEffect(() => {
    registerKitchenPrompt(() => new Promise((resolve) => {
      answer.current?.(null);
      answer.current = resolve;
      setOpen(true);
    }));
    return () => {
      registerKitchenPrompt(null);
      answer.current?.(null);
      answer.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open || kitchens) return undefined;
    let cancelled = false;
    api.get("/inventory/godowns")
      .then(({ data }) => { if (!cancelled) setKitchens((Array.isArray(data) ? data : []).filter((row) => row.active !== false).sort((a, b) => a.name.localeCompare(b.name))); })
      .catch(() => { if (!cancelled) setKitchens([]); });
    return () => { cancelled = true; };
  }, [open, kitchens]);

  if (!open) return null;
  return (
    <Modal title="Which kitchen is this for?" onClose={() => settle(null)} actions={<Button variant="ghost" onClick={() => settle(null)}>Cancel</Button>}>
      <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--muted)" }}>You are looking at every kitchen, and this needs one. Pick the kitchen and it will be done for it.</p>
      <div style={{ display: "grid", gap: 8 }}>
        {!kitchens ? <p style={{ margin: 0, color: "var(--muted)" }}>Loading kitchens…</p>
          : kitchens.length === 0 ? <p style={{ margin: 0, color: "var(--muted)" }}>No kitchens could be loaded.</p>
          : kitchens.map((row) => <Button key={row._id} onClick={() => settle(String(row._id))}>{row.isCentralStore ? `${row.name} (central store)` : row.name}</Button>)}
      </div>
    </Modal>
  );
}
