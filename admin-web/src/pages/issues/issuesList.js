// Pure helpers behind the Issues tabs for damaged stock, messages and equipment repairs (GET /api/issues).
import { formatDateTime } from "../../businessTime.js";

export const KINDS = Object.freeze({
  damaged_stock: { label: "Damaged stock", empty: "No damaged stock has been reported." },
  message: { label: "Messages", empty: "No messages from the kitchens." },
  equipment: { label: "Equipment repairs", empty: "No repairs have been asked for." },
});

/** What each status is called, per kind. A repair reads Open, In progress, Completed; the rest read New, Being looked at, Answered. */
const WORDS = {
  default: { open: "New", acknowledged: "Being looked at", resolved: "Answered" },
  equipment: { open: "Open", acknowledged: "In progress", resolved: "Completed" },
};
export const statusLabel = (kind, status) => (WORDS[kind] || WORDS.default)[status] || status;
export const STATUS_TONE = Object.freeze({ open: "expired", acknowledged: "soon", resolved: "ok" });

/** The button words for the two steps, per kind. */
export const ACTION_WORDS = Object.freeze({
  default: { look: "Mark as being looked at", answer: "Answer and close", prompt: "What was done?", note: "The kitchen reads exactly these words, with your name on them.", send: "Send answer and close", placeholder: "For example: we will replace the two wet sacks today." },
  equipment: { look: "Mark as in progress", answer: "Complete the repair", prompt: "What was done?", note: "The kitchen reads exactly these words, with your name on them.", send: "Send and mark completed", placeholder: "For example: the technician fixed the thermostat on 15 Nov." },
});
export const actionWords = (kind) => ACTION_WORDS[kind] || ACTION_WORDS.default;

export const isWaiting = (issue) => issue.status !== "resolved";
export const canAcknowledge = (issue) => issue.status === "open";
export const canAnswer = (issue) => issue.status !== "resolved";

/** "Everything" or "Needs handling" (open and being looked at), newest first as the server sends them. */
export const filterIssues = (issues = [], show = "all") => (show === "waiting" ? issues.filter(isWaiting) : issues);
export const waitingCount = (issues = []) => issues.filter(isWaiting).length;

/** The card's title: the reason, and for a repair which equipment. */
export const titleOf = (issue) => (issue.kind === "equipment" && issue.equipmentName ? `${issue.category} · ${issue.equipmentName}` : issue.category);

/** "Issue #12 · Cook Asha · Main Kitchen · 14/11/2026, 15:40 IST" */
export const metaOf = (issue) => [`Issue #${issue.number}`, issue.raisedBy, issue.kitchen?.name, issue.createdAt && formatDateTime(issue.createdAt)].filter(Boolean).join(" · ");

/** The damaged items as short text: "Rice 2 kg, Dal 1 kg". */
export const itemsText = (issue) => (issue.items || []).map((line) => `${line.name} ${Number(line.qtyBaseUnit).toLocaleString("en-IN", { maximumFractionDigits: 3 })}${line.unit ? ` ${line.unit}` : ""}`).join(", ");

/** The sentence under "Picked up": who started it, when. */
export const lookedAtText = (issue) => (issue.acknowledged ? `${issue.kind === "equipment" ? "In progress" : "Picked up"} by ${issue.acknowledged.by || "the office"} · ${formatDateTime(issue.acknowledged.at)}` : "");

/** Export columns, one row per issue. */
export const exportColumns = (kind) => [
  { label: "Issue #", type: "number", value: (i) => i.number },
  { label: "Kitchen", value: (i) => i.kitchen?.name || "" },
  { label: "Reason", value: (i) => i.category },
  ...(kind === "equipment" ? [{ label: "Equipment", value: (i) => i.equipmentName }] : []),
  ...(kind === "damaged_stock" ? [{ label: "Items", value: (i) => itemsText(i) }] : []),
  { label: "What was reported", value: (i) => i.note },
  { label: "Raised by", value: (i) => i.raisedBy },
  { label: "Raised", value: (i) => (i.createdAt ? formatDateTime(i.createdAt) : "") },
  { label: "Status", value: (i) => statusLabel(i.kind, i.status) },
  { label: "Picked up by", value: (i) => i.acknowledged?.by || "" },
  { label: "Answer", value: (i) => i.answer?.text || "" },
  { label: "Answered by", value: (i) => i.answer?.by || "" },
  { label: "Answered", value: (i) => (i.answer?.at ? formatDateTime(i.answer.at) : "") },
];
