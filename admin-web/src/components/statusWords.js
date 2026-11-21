// The rule every status-word row follows (Anand, 2026-11-20): each word explains itself in a small box on hover, so every word
// list must give each word a `hint`. Checked two ways: components/statusWords.test.js covers every list in the app (add a new list
// there), and StatusWords warns in the browser console while developing if a page passes a word without one.

/** Labels of the words that have no hint text. */
export const missingHints = (words = []) => words.filter((word) => !String(word?.hint || "").trim()).map((word) => word?.label || word?.value || "?");
