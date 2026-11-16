import mongoose from "mongoose";

/**
 * One line of the activity log: something an admin (or a kitchen user) changed, in a sentence a person can read.
 * Written by modules/activity/activityLogger.js at the moment of the change, in the same transaction when the change has one.
 * Append-only, like UserAdminAudit. Changes that already have their own record (orders' histories, the user audit, feature
 * switches, stock adjustments, issues, transfers…) are not written here; the activity reader merges them in.
 */
export const ACTIVITY_AREAS = Object.freeze(["stock", "usage", "products", "kitchens", "suppliers", "settings", "schedules"]);

const activityLogSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now, required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  actorName: { type: String, default: "" },
  actorRole: { type: String, default: "" },
  // The kitchen a super admin was acting for (X-Act-As-Kitchen), when they were.
  actingForKitchenId: { type: mongoose.Schema.Types.ObjectId, ref: "Godown", default: null },
  area: { type: String, enum: ACTIVITY_AREAS, required: true },
  action: { type: String, required: true },
  summary: { type: String, required: true, maxlength: 500 },
  // The kitchen the change concerns, for the kitchen filter.
  kitchenId: { type: mongoose.Schema.Types.ObjectId, ref: "Godown", default: null },
  entityType: { type: String, default: "" },
  entityId: { type: mongoose.Schema.Types.ObjectId, default: null },
  details: { type: Object, default: null },
}, { versionKey: false });
activityLogSchema.index({ at: -1, _id: -1 });
activityLogSchema.index({ area: 1, at: -1 });

const appendOnly = function (next) { next(new Error("Activity log entries are append-only")); };
for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "findOneAndReplace", "replaceOne", "findOneAndDelete", "deleteMany"]) activityLogSchema.pre(op, appendOnly);
activityLogSchema.pre("deleteOne", { document: true, query: true }, appendOnly);
activityLogSchema.pre("save", function (next) { return this.isNew ? next() : next(new Error("Activity log entries are append-only")); });

export const ActivityLog = mongoose.model("ActivityLog", activityLogSchema, "activitylogs");
