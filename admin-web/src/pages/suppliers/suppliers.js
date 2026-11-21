// Pure helpers behind the Suppliers tab. The server repeats every check (routes/supplierRoutes.js).

// Status words over the list, each with a hover `hint` (2026-11-20; components/statusWords.test.js checks every word has one).
export const STATUS_WORDS = Object.freeze([
  { value: "active", label: "Active", tone: "green", hint: "Suppliers you can choose when placing an order." },
  { value: "archived", label: "Archived", tone: "grey", hint: "No longer chosen for new orders. Past orders keep their name and FSSAI licence." },
  { value: "all", label: "All", tone: "blue", hint: "Every supplier, active and archived." },
]);

export const emptySupplierForm = () => ({ name: "", fssaiLicence: "", phone: "", active: true });

export const formFromSupplier = (supplier) => ({
  name: supplier.name || "", fssaiLicence: supplier.fssaiLicence || "", phone: supplier.phone || "", active: supplier.active !== false
});

/** The licence as digits only, so "1234 5678 9012 34" and "12345678901234" are the same. */
export const normalizeLicence = (text) => String(text || "").replace(/\s+/g, "");

export const validateSupplierForm = (form) => {
  const errors = {};
  if (!form.name.trim()) errors.name = "Enter the supplier's name.";
  else if (form.name.trim().length > 120) errors.name = "Keep the name under 120 characters.";
  // The licence can be added later (Anand, 2026-11-20), but one that is typed must be 14 digits.
  const licence = normalizeLicence(form.fssaiLicence);
  if (licence && !/^\d{14}$/.test(licence)) errors.fssaiLicence = "The FSSAI licence number is 14 digits.";
  return errors;
};

export const payloadFromSupplierForm = (form) => ({
  name: form.name.trim(), fssaiLicence: normalizeLicence(form.fssaiLicence), phone: form.phone.trim(), active: form.active
});

/** "1234 5678 9012 34" for reading a licence off the screen. */
export const formatLicence = (licence) => normalizeLicence(licence).replace(/(\d{4})(?=\d)/g, "$1 ");
