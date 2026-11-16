// "Tell the office on WhatsApp": the link and the message. The office number comes from the server (Settings › Office contact).

/** wa.me link for a stored number (+919876543210) with the text filled in. */
export const waLink = (phone, text) => `https://wa.me/${String(phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;

const KIND_WORD = { damaged_stock: "damaged stock report", message: "message", equipment: "repair request" };
const NOTE_LIMIT = 300;

/** The message to the office: which kitchen, which issue, and what was written. No prices. */
export const officeMessage = ({ kitchen, issue }) => {
  const title = issue.kind === "equipment" && issue.equipmentName ? `${issue.category} · ${issue.equipmentName}` : issue.category;
  const note = String(issue.note || "").trim();
  const short = note.length > NOTE_LIMIT ? `${note.slice(0, NOTE_LIMIT).trimEnd()}…` : note;
  return `Hello, this is ${kitchen || "a kitchen"}. I sent a ${KIND_WORD[issue.kind] || "message"} in the MKM app (Issue #${issue.number}: ${title}). ${short}`;
};

/** "Sent ✓ by Asha · 14 Nov" once the tap has been recorded; otherwise "". */
export const sentLine = (step) => (step
  ? `Sent ✓ by ${step.by || "you"} · ${new Date(step.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
  : "");

/** Whether the button is offered: only while the office has not answered (the answer itself arrives in the app). */
export const canTellOffice = (issue) => issue.status !== "resolved";
