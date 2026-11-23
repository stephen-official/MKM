// The WhatsApp message language (Anand, 2026-11-21): English or Telugu, remembered on this computer. Every WhatsApp message the
// admin console writes follows it (the WhatsApp update popup, the Notify box, sign-in details, issue replies).
const LANGUAGE_KEY = "mkm.whatsapp.language";

export const LANGUAGES = Object.freeze([{ value: "en", label: "English" }, { value: "te", label: "తెలుగు" }]);
export const savedLanguage = () => { try { return localStorage.getItem(LANGUAGE_KEY) === "te" ? "te" : "en"; } catch { return "en"; } };
export const saveLanguage = (language) => { try { localStorage.setItem(LANGUAGE_KEY, language === "te" ? "te" : "en"); } catch { /* not remembered */ } };
