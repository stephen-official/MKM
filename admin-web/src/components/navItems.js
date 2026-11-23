import {
  ArrowLeftRight, BookOpen, Download, ReceiptText, Boxes, Package, CalendarClock, ChartColumn, ClipboardCheck, ClipboardList, Gauge, ShoppingCart, SlidersHorizontal, ToggleRight, Users, Utensils, Warehouse, Settings, Store, TriangleAlert, ScrollText, House
} from "lucide-react";
import { ACTION_SOURCE, needsAction } from "../pages/purchasing/purchasing.js";

export const NAV = [
  { label: "Products", path: "/products", icon: Package, feature: "products", section: "Setup" },
  { label: "Inventory Setup", path: "/inventory-info", icon: Boxes, feature: "inventory", section: "Setup" },
  { label: "Purchase Planning", path: "/indent", icon: ClipboardList, feature: "indent", section: "Stock Operations" },
  { label: "Purchase Orders", path: "/purchase-orders", icon: ShoppingCart, feature: "purchase-orders", section: "Stock Operations" },
  { label: "Stock Levels", path: "/godowns", icon: Warehouse, feature: "godowns", section: "Stock Operations" },
  { label: "Stock Transfers", path: "/transfer-stock", icon: ArrowLeftRight, feature: "transfer-stock", section: "Stock Operations" },
  { label: "Usage Approvals", path: "/requests", icon: ClipboardCheck, feature: "requests", section: "Usage" },
  { label: "Usage Records", path: "/consumption", icon: Utensils, feature: "consumption", section: "Usage" },
  { label: "Exports", path: "/reports", icon: ChartColumn, feature: "reports", section: "Records" },
  { label: "Product Ledger", path: "/product-ledger", icon: BookOpen, feature: "product-ledger", section: "Records" },
  { label: "Transactions", path: "/transactions", icon: ReceiptText, feature: "transactions", section: "Records" },
  { label: "Export", path: "/exports", icon: Download, feature: "transactions", section: "Records" }
];

/** Super-admin-only pages. They are not feature flags and cannot be disabled. */
export const SUPER_NAV = [
  { label: "Home", path: "/home", icon: House, section: "Workspace" },
  { label: "Executive Report", path: "/executive-report", icon: Gauge, section: "Executive" },
  { label: "Feature Visibility", path: "/feature-visibility", icon: ToggleRight, section: "Administration" },
  { label: "Users", path: "/users", icon: Users, section: "Administration" },
  { label: "Report Schedules", path: "/report-schedules", icon: CalendarClock, section: "Executive", hiddenFromNav: true },
  // Units, pack names, product groups and ordering rules (Anand, 2026-11-02: its own nav entry for now).
  { label: "Settings", path: "/settings", icon: SlidersHorizontal, section: "Manage" }
];

/**
 * The sidebar is intentionally organised around workflows rather than database
 * entities. `tabs` point back to NAV/SUPER_NAV routes so feature flags and old
 * bookmarks keep their original meaning.
 */
export const WORKSPACE_NAV = [
  {
    // tabsRight: the tab strip sits on the right, above the page's Export / Add buttons (Anand, 2026-11-17).
    label: "Master data", path: "/catalog", icon: Package, section: "Workspace", tabsRight: true,
    tabs: [
      // Super-admins see how many products wait on them for a price (only they may set one).
      { label: "Products", slug: "products", route: "/products", feature: "products", countFor: "super_admin", pendingCount: { path: "/products", count: (data) => data?.counts?.needsPrice || 0 } },
      // Kitchens' "add this product" requests, promoted from a tab inside Products (Anand, 2026-11-01). The count of pending ones sits on the tab.
      { label: "Product requests", slug: "requests", route: "/products/requests", feature: "products", pendingCount: "/product-requests" },
      // Suppliers moved here from Purchasing (Anand, 2026-11-18). Its API is part of the purchase-orders feature.
      { label: "Suppliers", slug: "suppliers", route: "/suppliers", feature: "purchase-orders" }
    ]
  },
  {
    // tabsRight like Master data: tab strip top right, title level with it, status words under the title (Anand, 2026-11-18).
    label: "Purchasing", path: "/purchasing", icon: ShoppingCart, section: "Workspace", tabsRight: true,
    tabs: [
      // A red dot when something there waits on the admin (Anand, 2026-11-21; purchasing.js ACTION_WORDS).
      { label: "Planning", slug: "planning", route: "/indent", feature: "indent", actionDot: { path: ACTION_SOURCE, show: (data) => needsAction(data?.items, "planning") } },
      { label: "Purchasing", slug: "orders", route: "/purchase-orders", feature: "purchase-orders", actionDot: { path: ACTION_SOURCE, show: (data) => needsAction(data?.items, "orders") } },
      // Sending placed orders to the kitchens; its actions are part of the purchase-orders feature (Anand, 2026-11-18).
      { label: "Distribution", slug: "distribution", route: "/distribution", feature: "purchase-orders", actionDot: { path: ACTION_SOURCE, show: (data) => needsAction(data?.items, "distribution") } }
    ]
  },
  {
    // tabsRight like Master data and Purchasing (2026-11-19).
    label: "Stock", path: "/stock", icon: Warehouse, section: "Workspace", tabsRight: true,
    tabs: [
      { label: "Levels", slug: "levels", route: "/godowns", feature: "godowns" },
      { label: "Transfers", slug: "transfers", route: "/transfer-stock", feature: "transfer-stock" }
    ]
  },
  {
    // Follows the kitchen picked in the side menu; Home, Orders and History come later.
    label: "Store", path: "/store", icon: Store, section: "Workspace",
    tabs: [
      { label: "Home", slug: "home", route: "/store-home", feature: "godowns" },
      { label: "Stock", slug: "stock", route: "/store-stock", feature: "godowns" },
      { label: "Orders", slug: "orders", route: "/store-orders", feature: "indent" },
      { label: "History", slug: "history", route: "/store-history", feature: "consumption" }
    ]
  },
  {
    label: "Usage", path: "/usage", icon: Utensils, section: "Workspace",
    tabs: [
      { label: "Approvals", slug: "approvals", route: "/requests", feature: "requests" },
      { label: "Records", slug: "records", route: "/consumption", feature: "consumption" }
    ]
  },
  {
    label: "Reports", path: "/records", icon: ChartColumn, section: "Workspace",
    tabs: [
      // Every usage record, purchase and transfer, one row per record (HungerHunt Transactions; Anand, 2026-11-14).
      { label: "Transactions", slug: "transactions", route: "/transactions", feature: "transactions" },
      // One file of a period's records, with a preview (HungerHunt Export). The page below keeps the raw one-type-at-a-time exports.
      { label: "Export", slug: "export", route: "/exports", feature: "transactions" },
      { label: "Raw records", slug: "reports", route: "/reports", feature: "reports" },
      { label: "Product ledger", slug: "ledger", route: "/product-ledger", feature: "product-ledger" }
    ]
  }
];

export const SUPER_WORKSPACE_NAV = [
  // The super admin's landing page: what needs attention, the latest changes, quick links. Listed first in the side menu.
  { label: "Home", path: "/home", icon: House, section: "Workspace", superOnly: true, first: true },
  {
    // What the kitchens are telling the office: one queue, a tab per kind (HungerHunt Issues). Delivery problems and usage
    // corrections moved here from Purchasing and Usage; the new kinds (damaged stock, messages, repairs) join as tabs.
    label: "Issues", path: "/issues", icon: TriangleAlert, section: "Workspace", superOnly: true,
    tabs: [
      { label: "Delivery problems", slug: "delivery", route: "/issues-delivery", pendingCount: { path: "/delivery-tickets?status=open", count: (data) => (Array.isArray(data) ? data.length : 0) } },
      { label: "Damaged stock", slug: "damaged", route: "/issues-damaged", pendingCount: { path: "/issues?kind=damaged_stock&status=waiting", count: (data) => (Array.isArray(data) ? data.length : 0) } },
      { label: "Messages", slug: "messages", route: "/issues-messages", pendingCount: { path: "/issues?kind=message&status=waiting", count: (data) => (Array.isArray(data) ? data.length : 0) } },
      { label: "Equipment repairs", slug: "equipment", route: "/issues-equipment", pendingCount: { path: "/issues?kind=equipment&status=waiting", count: (data) => (Array.isArray(data) ? data.length : 0) } },
      { label: "Corrections", slug: "corrections", route: "/issues-corrections", pendingCount: "/usage-corrections" }
    ]
  },
  { label: "Executive Report", path: "/executive-report", icon: Gauge, section: "Super admin" },
  {
    // `flat`: the side menu lists these tabs directly (Users, Feature visibility…) instead of one entry for the group.
    label: "Administration", path: "/administration", icon: Settings, section: "Super admin", superOnly: true, flat: true,
    tabs: [
      { label: "Users", slug: "users", route: "/users", icon: Users },
      { label: "Feature visibility", slug: "features", route: "/feature-visibility", icon: ToggleRight },
      { label: "Report schedules", slug: "schedules", route: "/report-schedules", icon: CalendarClock },
      // What changed, who did it, when (Phase 4 H): the app's own log plus the records that already tell their story.
      { label: "Activity log", slug: "activity", route: "/activity", icon: ScrollText }
    ]
  },
  { label: "Settings", path: "/settings", icon: SlidersHorizontal, section: "Super admin" }
];
