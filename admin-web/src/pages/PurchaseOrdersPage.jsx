import { useState } from "react";
import { Users, Building2, Plus } from "lucide-react";
import { PageHeader, Button, Tabs } from "../components/ui/index.jsx";
import { SharedOrdersPanel } from "./sharedOrders/SharedOrdersPanel.jsx";
import { SuppliersPanel } from "./suppliers/SuppliersPanel.jsx";

// The old buying list (History and Intake) was removed on 2026-11-18; shared orders are the only way to buy.
const VIEW_TABS = [
  { value: "shared", label: "Shared orders", icon: <Users size={14} /> },
  { value: "suppliers", label: "Suppliers", icon: <Building2 size={14} /> }
];

export const PurchaseOrdersPage = () => {
  const [view, setView] = useState("shared");
  // The Shared orders tab's "Raise order" dialog; the button lives in the page header.
  const [raising, setRaising] = useState(false);

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <PageHeader
        title="Purchase Orders"
        actions={
          view === "shared" ? (
            <Button onClick={() => setRaising(true)}><Plus size={18} /> Raise order</Button>
          ) : undefined
        }
      >
        <Tabs items={VIEW_TABS} value={view} onChange={setView} label="Purchase order views" />
      </PageHeader>

      {view === "shared" ? <SharedOrdersPanel raising={raising} onRaiseClose={() => setRaising(false)} /> : <SuppliersPanel />}
    </div>
  );
};
