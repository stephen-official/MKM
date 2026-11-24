import { OFFICE_SETTING_ID, OfficeSetting } from "../models/OfficeSettingModel.js";

/*
 * The delivery address (Settings › Office contact) printed at the top of every Excel and PDF the app makes (Anand,
 * 2026-11-24), as one line "Deliver to: …"; nothing when no address is saved. Keep deliverToText in step with
 * admin-web/src/tableExport.js.
 */
export const deliverToText = (address) => {
  const line = String(address ?? "").split("\n").map((part) => part.trim().replace(/,+$/, "").trim()).filter(Boolean).join(", ");
  return line ? `Deliver to: ${line}` : "";
};

/** "Deliver to: …" from the saved address, or "" when none is saved. */
export const readDeliverTo = async () => deliverToText((await OfficeSetting.findById(OFFICE_SETTING_ID).lean())?.deliveryAddress);
