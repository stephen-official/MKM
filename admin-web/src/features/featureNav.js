import { NAV, SUPER_NAV, WORKSPACE_NAV, SUPER_WORKSPACE_NAV } from "../components/navItems.js";
import { isSuperAdmin } from "../roles.js";

const SECTION_ORDER = ["Workspace", "Super admin"];
export const NO_ACCESS_PATH = "/no-access";

const enabled = (flags, key) => !flags || flags[key] !== false;

export const buildSections = ({ flags, role }) => {
  const superAdmin = isSuperAdmin(role);
  const items = WORKSPACE_NAV
    .filter((workspace) => superAdmin || workspace.tabs.some((tab) => enabled(flags, tab.feature)))
    .map((workspace) => ({
      ...workspace,
      // An admin's side menu lists only the tabs their account may open (the tab strip does the same).
      tabs: superAdmin ? workspace.tabs : workspace.tabs.filter((tab) => enabled(flags, tab.feature)),
      hiddenFromAdmins: superAdmin && workspace.tabs.every((tab) => !enabled(flags, tab.feature))
    }));
  if (superAdmin) items.push(...SUPER_WORKSPACE_NAV);
  items.sort((a, b) => Number(Boolean(b.first)) - Number(Boolean(a.first)));
  return SECTION_ORDER
    .map((title) => ({ title, items: items.filter((item) => item.section === title) }))
    .filter((section) => section.items.length > 0);
};

export const disabledFeatureForPath = (path, { flags, role }) => {
  if (isSuperAdmin(role)) return null;
  const item = NAV.find((n) => n.path === path);
  return item && !enabled(flags, item.feature) ? item.feature : null;
};

export const isPathAllowed = (path, { flags, role }) => {
  const workspace = [...WORKSPACE_NAV, ...SUPER_WORKSPACE_NAV].find((item) => path === item.path || path.startsWith(`${item.path}/`));
  if (workspace) {
    if (workspace.superOnly && !isSuperAdmin(role)) return false;
    if (!workspace.tabs) return isSuperAdmin(role);
    return isSuperAdmin(role) || workspace.tabs.some((tab) => enabled(flags, tab.feature));
  }
  if (SUPER_NAV.some((n) => n.path === path)) return isSuperAdmin(role);
  return disabledFeatureForPath(path, { flags, role }) === null;
};

export const firstAllowedPath = ({ flags, role }) => {
  const first = buildSections({ flags, role }).flatMap((s) => s.items).find((item) => !item.hiddenFromAdmins);
  return first ? first.path : NO_ACCESS_PATH;
};

/* The four tabs kept at the bottom of a phone, in this order. An account that cannot open one simply gets
   fewer. (Choosing your own four is a later step; there is no Home page until the dashboard exists.) */
export const PHONE_TAB_PATHS = ["/purchasing", "/stock", "/usage", "/records"];

export const phoneTabs = (sections) => {
  const items = sections.flatMap((section) => section.items).filter((item) => !item.hiddenFromAdmins);
  return PHONE_TAB_PATHS.map((path) => items.find((item) => item.path === path)).filter(Boolean);
};
