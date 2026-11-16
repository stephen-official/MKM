// Pure helpers behind the Users page: which tab a person is on, filtering, and the checks for adding someone.
import { isKitchenRole, isSuperAdmin } from "../../roles.js";
import { isMobile } from "../kitchens/kitchenUsers.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD = 8; // backend MIN_PASSWORD_LENGTH

export const TABS = Object.freeze([
  { value: "staff", label: "Kitchen staff" },
  { value: "admins", label: "Admins" },
  { value: "off", label: "Switched off" },
]);

/** Anyone switched off is on "Switched off"; otherwise kitchen accounts are staff and the rest are admins. */
export const tabOf = (user) => (user.active === false ? "off" : isKitchenRole(user.role) ? "staff" : "admins");

export const tabCounts = (users = []) => {
  const counts = { staff: 0, admins: 0, off: 0 };
  users.forEach((user) => { counts[tabOf(user)] += 1; });
  return counts;
};

/** A tab's people after the search box (name, login ID or WhatsApp number) and the kitchen filter, A to Z. */
export const filterUsers = (users = [], { tab = "staff", query = "", kitchenId = "" } = {}) => {
  const needle = query.trim().toLowerCase();
  return users
    .filter((user) => tabOf(user) === tab)
    .filter((user) => !kitchenId || String(user.godownId || "") === String(kitchenId))
    .filter((user) => !needle || [user.name, user.email, user.phone].some((text) => String(text || "").toLowerCase().includes(needle)))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
};

/** Whether a person can be switched off from the list; the reason is shown as the button's tooltip. */
export const switchOffBlock = (user, selfId) => (String(user._id) === String(selfId) ? "You cannot switch off your own account." : "");

/** What a new account still needs, by what kind it is. Kitchen staff get a password straight away; admins get an invitation email. */
export const newUserErrors = (form) => {
  const errors = {};
  if (!form.name.trim()) errors.name = "Enter a name.";
  if (!EMAIL.test(form.email.trim())) errors.email = "Enter a valid email or Login ID.";
  if (isKitchenRole(form.role)) {
    if (!form.godownId) errors.godownId = "Choose a kitchen.";
    if (form.password.length < MIN_PASSWORD) errors.password = `The password needs at least ${MIN_PASSWORD} characters.`;
    if (!isMobile(form.phone)) errors.phone = "Enter the 10-digit WhatsApp number.";
  } else if (isSuperAdmin(form.role) && form.confirmSuperAdmin !== true) {
    errors.confirmSuperAdmin = "Tick to confirm super-admin access.";
  }
  return errors;
};

/** The request body for a new account. */
export const newUserPayload = (form) => (isKitchenRole(form.role)
  ? { name: form.name.trim(), email: form.email.trim(), phone: form.phone, role: "user", godownId: form.godownId, password: form.password }
  : { name: form.name.trim(), email: form.email.trim(), role: form.role, ...(isSuperAdmin(form.role) ? { confirmSuperAdmin: true } : {}) });
