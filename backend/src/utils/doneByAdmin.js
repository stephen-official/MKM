import { User } from "../models/User.js";
import { PRIVILEGED_ROLES } from "./roles.js";

/* "Done by admin": a super admin can do a kitchen's own jobs for it (middleware/actAsKitchen.js), and the record then
   names the admin as the doer. These helpers let a kitchen's own lists say so: the ids of everyone in an admin-tier role,
   and whether a record's doer is one of them. */

/** The ids (as strings) of every admin and super admin. Small and read per request, so a role change shows at once. */
export const adminUserIds = async () => new Set((await User.find({ role: { $in: PRIVILEGED_ROLES } }).select("_id").lean()).map((user) => String(user._id)));

const idOf = (ref) => String(ref?._id || ref || "");

/** True when the doer (a user id, or a populated user) is in the set of admin ids. */
export const isAdminDoer = (admins, doer) => Boolean(doer) && admins.has(idOf(doer));
