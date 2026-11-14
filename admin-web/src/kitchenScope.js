import { useEffect, useRef, useSyncExternalStore } from "react";
import { isSuperAdmin } from "./roles.js";

/* "View as kitchen": which kitchen (or the central store) a super admin is looking at.
   Copied from HungerHunt's schoolContext.js. The pick is remembered per browser and travels on every request as
   X-Kitchen-Id (api.js adds it). Absent or "all" means every kitchen. The server reads the header for a super admin
   only, so sending it is never a permission: this file just keeps other accounts from sending a choice they cannot make.
   It imports nothing from api.js (api.js imports it). */

export const KITCHEN_STORAGE_KEY = "adminKitchen";
export const ALL_KITCHENS = "all";
export const ALL_KITCHENS_LABEL = "All kitchens";
export const KITCHEN_CHANGED_EVENT = "mkm:kitchen-changed";

const listeners = new Set();
const notify = () => listeners.forEach((listener) => listener());

const announce = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(KITCHEN_CHANGED_EVENT)); };

export const getSelectedKitchen = () => {
  try {
    return localStorage.getItem(KITCHEN_STORAGE_KEY) || ALL_KITCHENS;
  } catch {
    return ALL_KITCHENS;
  }
};

export const setSelectedKitchen = (id) => {
  const next = id || ALL_KITCHENS;
  if (next === getSelectedKitchen()) return; // already showing it: nothing changes, so nothing refetches
  try {
    if (next === ALL_KITCHENS) localStorage.removeItem(KITCHEN_STORAGE_KEY);
    else localStorage.setItem(KITCHEN_STORAGE_KEY, next);
  } catch {
    // Storage blocked: the choice lasts until the page reloads.
  }
  notify();
  announce();
};

/** Sign-out or an expired session: the next person starts on all kitchens, not on the last person's pick. */
export const clearSelectedKitchen = () => {
  try {
    localStorage.removeItem(KITCHEN_STORAGE_KEY);
  } catch {
    // Nothing remembered to forget.
  }
  notify();
};

/* The pick is per browser, so a second tab shares it, but a tab is only told about its own changes. `storage`
   fires in every OTHER tab when the key changes; treat it as a local switch so that tab's screen follows. */
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== KITCHEN_STORAGE_KEY && event.key !== null) return;
    notify();
    announce();
  });
}

/** What the request interceptor adds. Only a super admin has a choice; the role is the one api.js stores. */
export const kitchenHeaders = () => {
  let role = null;
  try {
    role = localStorage.getItem("userRole");
  } catch {
    // Storage blocked: no stored role, so no header.
  }
  return isSuperAdmin(role) ? { "X-Kitchen-Id": getSelectedKitchen() } : {};
};

/** The server said that kitchen is gone (400 UNKNOWN_KITCHEN): fall back to all kitchens. */
export const handleUnknownKitchen = () => setSelectedKitchen(ALL_KITCHENS);

const subscribe = (listener) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useSelectedKitchen = () => ({
  kitchen: useSyncExternalStore(subscribe, getSelectedKitchen),
  setKitchen: setSelectedKitchen
});

/** Runs `refetch` when the chosen kitchen changes, and only then. A page's first load is its own business.
    The effect runs after the render that sees the new kitchen, so `refetch` is that render's loader. */
export const useKitchenRefetch = (refetch) => {
  const { kitchen } = useSelectedKitchen();
  const seen = useRef(kitchen);
  useEffect(() => {
    if (seen.current === kitchen) return;
    seen.current = kitchen;
    refetch();
    // Only a change of kitchen fires this; the loader is whatever this render has.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kitchen]);
};

/** Whether a list shows its Kitchen column: only while every kitchen is chosen (HungerHunt's useSchoolColumn). */
export const useKitchenColumn = () => useSelectedKitchen().kitchen === ALL_KITCHENS;

/** "Act as kitchen": the axios config a kitchen job passes so the server runs it as that kitchen (super admin only; the
    server ignores it for anyone else). Name the kitchen on the call itself, never from the view-as pick, so a job is
    never done for a kitchen by accident: api.post("/user-transfers", body, actAs(kitchenId)). */
export const ACT_AS_HEADER = "X-Act-As-Kitchen";
export const actAs = (kitchenId) => ({ headers: { [ACT_AS_HEADER]: String(kitchenId) } });
