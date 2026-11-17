// Pure helpers behind the Users page: searching, and the checks for adding someone.
import { isKitchenRole, isSuperAdmin } from "../../roles.js";
import { isMobile } from "../kitchens/kitchenUsers.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD = 8; // backend MIN_PASSWORD_LENGTH

/** Everyone matching the search box (name, login ID or WhatsApp number), A to Z. */
export const searchUsers = (users = [], query = "") => {
  const needle = query.trim().toLowerCase();
  return users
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
