import { ActivityLog } from "../../models/ActivityLogModel.js";
import { Godown } from "../../models/InventoryModels.js";
import { User } from "../../models/User.js";

/**
 * Writes one activity-log line. `actor` is req.user (sub, role, optional actingAs). Pass `session` when the change runs in a
 * transaction so the line commits (or rolls back) with it. Without a session a failure to log is reported but never fails the
 * user's action: the change itself already happened.
 */
export const logActivity = async ({ actor, area, action, summary, kitchenId = null, entityType = "", entityId = null, details = null }, { session } = {}) => {
  const build = async () => {
    const user = await User.findById(actor.sub).select("name email").session(session || null).lean();
    // "{kitchen}" in the summary is filled with the name of the kitchen the change concerns.
    const kitchenName = kitchenId && String(summary).includes("{kitchen}") ? (await Godown.findById(kitchenId).select("name").session(session || null).lean())?.name || "a kitchen" : "";
    return {
      at: new Date(), actorId: actor.sub, actorName: user?.name || user?.email || "", actorRole: actor.role || "",
      actingForKitchenId: actor.actingAs ? actor.godownId || null : null,
      area, action, summary: String(summary).replaceAll("{kitchen}", kitchenName).slice(0, 500), kitchenId: kitchenId || null, entityType, entityId: entityId || null, details,
    };
  };
  if (session) {
    const [entry] = await ActivityLog.create([await build()], { session });
    return entry;
  }
  try {
    return await ActivityLog.create(await build());
  } catch (error) {
    console.error(`[activity] could not log ${action}: ${error.message}`);
    return null;
  }
};
