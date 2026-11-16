import mongoose from "mongoose";
import { ISSUE_KINDS } from "../../models/IssueModel.js";
import { fail } from "../../shared/httpErrors.js";

// Fixed lists, so the office can count and filter them (decided with the kitchen app's plain words in mind).
export const CATEGORIES = Object.freeze({
  damaged_stock: ["Spoiled", "Broken or leaking", "Pest damage", "Expired before use", "Other"],
  message: ["Question", "Complaint", "Suggestion", "Something else"],
  equipment: ["Fridge or freezer", "Gas or stove", "Water or plumbing", "Electrical", "Utensils or tools", "Other"],
});
export const NOTE_MIN = 10;
export const NOTE_MAX = 1000;
export const ANSWER_MAX = 500;
export const MAX_LINES = 20;

const text = (value) => String(value ?? "").trim();

/** Checks what a kitchen sent and returns it cleaned. Errors are { code, message }. */
export const parseIssueInput = (body) => {
  const kind = text(body?.kind);
  if (!ISSUE_KINDS.includes(kind)) throw fail(400, "Choose what this is about.", "INVALID_KIND");
  const category = text(body?.category);
  if (!CATEGORIES[kind].includes(category)) throw fail(400, "Choose one of the listed reasons.", "INVALID_CATEGORY");
  const note = text(body?.note);
  if (note.length < NOTE_MIN) throw fail(400, `Please write at least ${NOTE_MIN} characters so the office can understand.`, "NOTE_TOO_SHORT");
  if (note.length > NOTE_MAX) throw fail(400, `Please keep it under ${NOTE_MAX} characters.`, "NOTE_TOO_LONG");
  const photoUrl = text(body?.photoUrl);
  if (photoUrl && (photoUrl.length > 500 || !/^(https?:\/\/|\/uploads\/)/.test(photoUrl))) throw fail(400, "That photo could not be used. Add it again.", "INVALID_PHOTO");

  const issue = { kind, category, note, photoUrl, items: [], equipmentName: "" };
  if (kind === "damaged_stock") {
    const lines = Array.isArray(body?.items) ? body.items : [];
    if (lines.length > MAX_LINES) throw fail(400, `List at most ${MAX_LINES} items.`, "TOO_MANY_ITEMS");
    const seen = new Set();
    issue.items = lines.map((line) => {
      const id = text(line?.stockItemId);
      const qty = Number(line?.qtyBaseUnit);
      if (!mongoose.isValidObjectId(id)) throw fail(400, "One of the items is not valid.", "INVALID_ITEM");
      if (!Number.isFinite(qty) || qty <= 0) throw fail(400, "Each item needs a quantity above zero.", "INVALID_QUANTITY");
      if (seen.has(id)) throw fail(400, "An item is listed twice.", "DUPLICATE_ITEM");
      seen.add(id);
      return { stockItemId: id, qtyBaseUnit: qty };
    });
  }
  if (kind === "equipment") {
    issue.equipmentName = text(body?.equipmentName);
    if (!issue.equipmentName) throw fail(400, "Say which equipment it is.", "EQUIPMENT_REQUIRED");
    if (issue.equipmentName.length > 100) throw fail(400, "Keep the equipment name under 100 characters.", "EQUIPMENT_TOO_LONG");
  }
  return issue;
};

/** The office's written answer: required, and the kitchen reads exactly these words. */
export const parseAnswer = (body) => {
  const answer = text(body?.answer);
  if (!answer) throw fail(400, "Write what was done. The kitchen reads these words.", "ANSWER_REQUIRED");
  if (answer.length > ANSWER_MAX) throw fail(400, `Keep the answer under ${ANSWER_MAX} characters.`, "ANSWER_TOO_LONG");
  return answer;
};
