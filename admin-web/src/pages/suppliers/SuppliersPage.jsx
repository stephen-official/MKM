import { SuppliersPanel } from "./SuppliersPanel.jsx";
import "../InventorySetup.css";

/** Master data › Suppliers (moved from Purchase Orders, Anand 2026-11-18). */
export function SuppliersPage() {
  return <div className="setup-shell"><div className="setup-page"><SuppliersPanel /></div></div>;
}
