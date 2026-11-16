// Pure helpers behind the Adjust stock popup on Stock › Levels (POST /api/procurement/stock-adjustments).

const clean = (text) => String(text ?? "").trim();
const numberOrNaN = (text) => (clean(text) === "" ? Number.NaN : Number(clean(text)));

/** What the stock will be after the change, rounded the way the server rounds it. */
export const newTotal = (current, change) => Math.round((Number(current || 0) + Number(change || 0)) * 1e6) / 1e6;

/** Problems with the quantity part of the form, in plain words; {} when it can be sent. */
export const adjustErrors = ({ kitchenId, change, reason }, current) => {
  const errors = {};
  const amount = numberOrNaN(change);
  if (!kitchenId) errors.kitchenId = "Choose the kitchen.";
  if (!Number.isFinite(amount) || amount === 0) errors.change = "Enter how much to add (like 12) or take away (like -3).";
  else if (newTotal(current, amount) < 0) errors.change = `Only ${current} in stock, so you cannot take away ${Math.abs(amount)}.`;
  if (clean(reason).length < 3) errors.reason = "Write a short reason, for example: stocktake correction.";
  else if (clean(reason).length > 500) errors.reason = "Keep the reason under 500 characters.";
  return errors;
};

export const adjustPayload = ({ kitchenId, stockItemId, change, reason }) => ({
  godownId: kitchenId, stockItemId, changeBaseUnit: Number(clean(change)), reason: clean(reason)
});

/** The low-stock level box: empty means "leave it"; otherwise zero or more. */
export const levelError = (text) => {
  if (clean(text) === "") return "";
  const value = Number(clean(text));
  return Number.isFinite(value) && value >= 0 ? "" : "The low-stock level must be 0 or more (0 means never flag).";
};

/** The server's reason for a refusal, in words for the screen. */
export const adjustMessage = (error) => {
  const body = error?.response?.data;
  if (body?.message) return body.message;
  return "Could not save. Check the connection and try again.";
};

/** One ledger line as the History popup shows it: a signed change and plain words for the kind. */
export const TYPE_WORDS = Object.freeze({ RECEIVED: "Received", CONSUMPTION: "Used", ADJUSTMENT: "Adjusted", TRANSFER_IN: "Transfer in", TRANSFER_OUT: "Transfer out", RETURN: "Returned" });
export const historyLine = (row) => {
  const change = Number(row.qtyIn || 0) - Number(row.qtyOut || 0);
  const kind = TYPE_WORDS[row.type] || String(row.type || "").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
  return { when: row.date, change, kind, note: row.type === "ADJUSTMENT" ? row.reference : row.reference && row.reference !== "CONSUMED" ? row.reference : "", balance: Number(row.balance || 0) };
};
