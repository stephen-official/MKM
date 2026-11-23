// "Tell the office on WhatsApp": the link and the message. The office number comes from the server (Settings › Office contact).

/** wa.me link for a stored number (+919876543210) with the text filled in. */
export const waLink = (phone, text) => `https://wa.me/${String(phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;

const KIND_WORD = { damaged_stock: "damaged stock report", message: "message", equipment: "repair request" };
// Telugu words for the kinds (Anand's sheet, 2026-11-21): damage, repair, message.
const KIND_WORD_TE = { damaged_stock: "డ్యామేజ్ రిపోర్ట్", message: "మెసేజ్", equipment: "రిపేర్ రిక్వెస్ట్" };
const NOTE_LIMIT = 300;

// The language of the message, chosen in the sheet and remembered on this phone; Telugu until changed (Anand, 2026-11-21).
const LANGUAGE_KEY = "mkm.whatsapp.language";
export const messageLanguage = () => { try { return localStorage.getItem(LANGUAGE_KEY) === "en" ? "en" : "te"; } catch { return "te"; } };
export const saveMessageLanguage = (language) => { try { localStorage.setItem(LANGUAGE_KEY, language === "en" ? "en" : "te"); } catch { /* not remembered */ } };

/**
 * The message to the office (Anand's wording, K01): which kitchen, which issue, and what was written, in English or Telugu. The
 * 💬 line only when something was written. No prices.
 */
export const officeMessage = ({ kitchen, issue }, language = "en") => {
  const te = language === "te";
  const title = issue.kind === "equipment" && issue.equipmentName ? `${issue.category} · ${issue.equipmentName}` : issue.category;
  const note = String(issue.note || "").trim();
  const short = note.length > NOTE_LIMIT ? `${note.slice(0, NOTE_LIMIT).trimEnd()}…` : note;
  const who = kitchen || (te ? "ఒక కిచెన్" : "a kitchen");
  return [
    te ? `హలో, ${who} నుండి:` : `Hello, ${who} here:`,
    te ? `📝 యాప్‌లో ${KIND_WORD_TE[issue.kind] || "మెసేజ్"} పంపాను` : `📝 Sent a ${KIND_WORD[issue.kind] || "message"} in the app`,
    `• #${issue.number}: ${title}`,
    ...(short ? [`💬 ${short}`] : []),
  ].join("\n");
};

/** "Sent ✓ by Asha · 14 Nov" once the tap has been recorded; otherwise "". */
export const sentLine = (step) => (step
  ? `Sent ✓ by ${step.by || "you"} · ${new Date(step.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
  : "");

/** Whether the button is offered: only while the office has not answered (the answer itself arrives in the app). */
export const canTellOffice = (issue) => issue.status !== "resolved";
