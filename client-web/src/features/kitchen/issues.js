// "Tell the office": what a kitchen can raise (damaged stock, a message, an equipment repair) and how its status reads.
// The reasons and limits below are the server's (backend/src/modules/issues/issueRules.js) — keep in step.

export const NOTE_MIN = 10;
export const NOTE_MAX = 1000;
export const MAX_LINES = 20;

export const ISSUE_KINDS = Object.freeze([
  { id: "damaged_stock", label: "Damaged stock", hint: "Spoiled, broken or leaking food" },
  { id: "message", label: "Message", hint: "A question, complaint or idea for the office" },
  { id: "equipment", label: "Equipment repair", hint: "Fridge, gas, water or anything broken" },
]);

export const CATEGORIES = Object.freeze({
  damaged_stock: ["Spoiled", "Broken or leaking", "Pest damage", "Expired before use", "Other"],
  message: ["Question", "Complaint", "Suggestion", "Something else"],
  equipment: ["Fridge or freezer", "Gas or stove", "Water or plumbing", "Electrical", "Utensils or tools", "Other"],
});

/** The status in the kitchen's words and the pill colour (kitchen-ui.css .kg-pill--soon / --low / --routine). */
export const issueStatus = (kind, status) => {
  const repair = kind === "equipment";
  if (status === "resolved") return { label: repair ? "Completed" : "Answered", tone: "routine" };
  if (status === "acknowledged") return { label: repair ? "In progress" : "Being looked at", tone: "low" };
  return { label: "Waiting for the office", tone: "soon" };
};

export const emptyIssue = (kind = "") => ({ kind, category: "", note: "", equipmentName: "", photoUrl: "", lines: [] });

/** The kitchen's stock as pick-list choices for damaged items: [{ id, name, unit }], A to Z, one per product. */
export const stockChoices = (items = []) => {
  const seen = new Map();
  items.forEach((item) => {
    const id = String(item?.stockItemId?._id || item?.stockItemId || "");
    if (!id || seen.has(id)) return;
    seen.set(id, { id, name: item?.stockItemId?.name || item?.name || "Unknown item", unit: item?.stockItemId?.unitId?.symbol || item?.unit || "" });
  });
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/** What the form still needs, in plain words; {} when it can be sent. */
export const issueErrors = (form) => {
  const errors = {};
  if (!form.kind) errors.kind = "Choose what this is about.";
  if (form.kind && !CATEGORIES[form.kind]?.includes(form.category)) errors.category = "Choose a reason.";
  if (form.kind === "equipment" && !form.equipmentName.trim()) errors.equipmentName = "Say which equipment it is.";
  const note = form.note.trim();
  if (note.length < NOTE_MIN) errors.note = `Please write at least ${NOTE_MIN} characters so the office can understand.`;
  else if (note.length > NOTE_MAX) errors.note = `Please keep it under ${NOTE_MAX} characters.`;
  if (form.lines.some((line) => !(Number(line.qty) > 0))) errors.lines = "Each item needs an amount above zero.";
  return errors;
};

/** The request body; only the fields that belong to the kind. */
export const issuePayload = (form) => ({
  kind: form.kind,
  category: form.category,
  note: form.note.trim(),
  ...(form.photoUrl ? { photoUrl: form.photoUrl } : {}),
  ...(form.kind === "equipment" ? { equipmentName: form.equipmentName.trim() } : {}),
  ...(form.kind === "damaged_stock" ? { items: form.lines.map((line) => ({ stockItemId: line.stockItemId, qtyBaseUnit: Number(line.qty) })) } : {}),
});

/** Add a damaged item (once per product) or take one off. */
export const addLine = (lines, choice) => (lines.some((line) => line.stockItemId === choice.id) || lines.length >= MAX_LINES
  ? lines : [...lines, { stockItemId: choice.id, name: choice.name, unit: choice.unit, qty: "1" }]);
export const removeLine = (lines, stockItemId) => lines.filter((line) => line.stockItemId !== stockItemId);

/** How many of this kitchen's issues have an answer waiting to be read (answered, newest first as sent by the server). */
export const answeredCount = (issues = []) => issues.filter((issue) => issue.status === "resolved").length;
