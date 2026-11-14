import mongoose from "mongoose";
import { Godown } from "../models/InventoryModels.js";
import { isSuperAdmin } from "../utils/roles.js";

/* "View as kitchen": which kitchen (or the central store) a super admin is looking at in the admin console.
   Same idea as HungerHunt's schoolScope. Decided here and nowhere else:
   - a super admin chooses with the X-Kitchen-Id header: a kitchen id, or "all". An absent header is "all".
   - everyone else (admins, kitchen users) is NOT affected: the header is not even read. A kitchen user is already
     pinned to their own kitchen by each route, and admins see every kitchen. So sending the header is never a permission.
   Sets req.kitchenScope = { all, id }. Reads filter with kitchenFilter(req); a route that stores the kitchen under
   another name passes the field. Mount it after authenticate and before the route handlers. */

export const KITCHEN_HEADER = "x-kitchen-id";

export const kitchenScope = async (req, res, next) => {
  req.kitchenScope = { all: true, id: null };
  if (!isSuperAdmin(req.user?.role)) return next();
  const wanted = String(req.headers?.[KITCHEN_HEADER] ?? "").trim();
  if (!wanted || wanted.toLowerCase() === "all") return next();
  const known = mongoose.isValidObjectId(wanted) && await Godown.exists({ _id: wanted });
  if (!known) return res.status(400).json({ code: "UNKNOWN_KITCHEN", message: "That kitchen does not exist any more. Showing all kitchens." });
  req.kitchenScope = { all: false, id: wanted };
  return next();
};

/** The query fragment that limits a read to the chosen kitchen. Empty while "all kitchens" is chosen. */
export const kitchenFilter = (req, field = "godownId") =>
  req.kitchenScope?.all === false ? { [field]: req.kitchenScope.id } : {};
