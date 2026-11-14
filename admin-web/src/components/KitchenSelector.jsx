import { useEffect, useMemo, useState } from "react";
import { Store } from "lucide-react";
import { api } from "../api.js";
import { useFeatureFlags } from "../features/FeatureFlagsContext.js";
import { ALL_KITCHENS, ALL_KITCHENS_LABEL, setSelectedKitchen, useSelectedKitchen } from "../kitchenScope.js";
import { Select } from "./ui/index.jsx";

/* "View as kitchen", at the top of the side menu (HungerHunt's school picker). Only a super admin has a choice;
   everyone else renders nothing. Every admin screen then narrows to that kitchen: the choice travels on each request
   (api.js) and screens refetch when it changes (kitchenScope.js useKitchenRefetch). Narrow rail: just the icon, with
   a dot while one kitchen is chosen. */
export function KitchenSelector() {
  const { isSuperAdmin } = useFeatureFlags();
  const { kitchen, setKitchen } = useSelectedKitchen();
  const [kitchens, setKitchens] = useState(null);

  useEffect(() => {
    if (!isSuperAdmin) return undefined;
    let cancelled = false;
    api.get("/inventory/godowns")
      .then(({ data }) => { if (!cancelled) setKitchens((Array.isArray(data) ? data : []).filter((row) => row.active !== false)); })
      .catch(() => { if (!cancelled) setKitchens([]); });
    return () => { cancelled = true; };
  }, [isSuperAdmin]);

  const options = useMemo(
    () => (kitchens || []).map((row) => ({ id: String(row._id), label: row.isCentralStore ? `${row.name} (central store)` : row.name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    [kitchens]
  );

  // A remembered kitchen that is gone (renamed away, switched off, or another person signed in here): all kitchens.
  useEffect(() => {
    if (kitchens && kitchen !== ALL_KITCHENS && !options.some((option) => option.id === kitchen)) setSelectedKitchen(ALL_KITCHENS);
  }, [kitchens, kitchen, options]);

  if (!isSuperAdmin) return null;
  const current = options.find((option) => option.id === kitchen);
  return (
    <div className="kitchen-pick" title={`Viewing: ${current ? current.label : ALL_KITCHENS_LABEL}`}>
      <span className="kitchen-pick__icon" aria-hidden="true">
        <Store size={20} strokeWidth={1.7} />
        {current && <span className="app-nav__dot" />}
      </span>
      <div className="kitchen-pick__control">
        <Select aria-label="Kitchen" value={current ? current.id : ALL_KITCHENS} onChange={(event) => setKitchen(event.target.value)}>
          <option value={ALL_KITCHENS}>{ALL_KITCHENS_LABEL}</option>
          {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </Select>
      </div>
    </div>
  );
}
