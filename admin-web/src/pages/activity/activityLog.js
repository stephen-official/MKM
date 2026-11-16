// Pure helpers behind the Activity log page (GET /api/activity).
import { formatDateTime } from "../../businessTime.js";

export const AREA_LABELS = Object.freeze({
  stock: "Stock", usage: "Usage", transfers: "Transfers", orders: "Orders", products: "Products", kitchens: "Kitchens",
  suppliers: "Suppliers", settings: "Settings", features: "Feature switches", schedules: "Report schedules", users: "Users", issues: "Issues",
});
export const areaLabel = (area) => AREA_LABELS[area] || area;

const ROLE_WORDS = { super_admin: "super admin", admin: "admin", user: "kitchen user" };
/** "Anand · super admin", plus "(for Junior Kitchen)" when a super admin was acting for a kitchen. */
export const whoText = (row) => [row.who?.name || "System", ROLE_WORDS[row.who?.role]].filter(Boolean).join(" · ") + (row.who?.actingFor ? ` (for ${row.who.actingFor})` : "");

export const whenText = (row) => formatDateTime(row.at);

/** The Export file's columns: one row per log line. */
export const EXPORT_COLUMNS = [
  { label: "When", value: whenText },
  { label: "Who", value: (row) => row.who?.name || "System" },
  { label: "Role", value: (row) => ROLE_WORDS[row.who?.role] || "" },
  { label: "Acting for", value: (row) => row.who?.actingFor || "" },
  { label: "Area", value: (row) => areaLabel(row.area) },
  { label: "What happened", value: (row) => row.summary },
  { label: "Kitchen", value: (row) => row.kitchen?.name || "" },
];

/** What the search box looks at. */
export const matchesSearch = (row, query) => {
  const needle = String(query || "").trim().toLowerCase();
  return !needle || [row.summary, row.who?.name, row.kitchen?.name, areaLabel(row.area)].some((text) => String(text || "").toLowerCase().includes(needle));
};
