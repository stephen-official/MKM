import mongoose from "mongoose";

export const OFFICE_SETTING_ID = "office";

// One document: the office's WhatsApp number, where kitchens send "Tell the office on WhatsApp" messages.
// Stored in one form: "+" and digits, e.g. +919876543210 (utils/phone.js). Absent or empty until a super admin sets it.
const officeSettingSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  whatsapp: { type: String, default: "" },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true, versionKey: false });

export const OfficeSetting = mongoose.model("OfficeSetting", officeSettingSchema, "officesettings");
