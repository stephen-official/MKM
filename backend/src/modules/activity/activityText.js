// The activity log's sentences: how each kind of record reads to a person. Pure, so they can be tested without a database.

const ROLE_WORDS = { super_admin: "super admin", admin: "admin", user: "kitchen user" };
export const roleWord = (role) => ROLE_WORDS[role] || String(role || "");
const qty = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
const list = (parts) => parts.filter(Boolean).join(", ");

/** A user account change (UserAdminAudit). `name` is the person it was about. */
export const userAuditSummary = (row, name) => {
  const who = name || row.after?.name || row.before?.name || "an account";
  switch (row.action) {
    case "create": return `Created the account for ${who} (${roleWord(row.after?.role)})`;
    case "send-reset": return `Sent ${who} a password link`;
    case "set-password": return `Set a new password for ${who}`;
    case "view-password": return `Viewed ${who}'s password`;
    case "update": {
      const before = row.before || {};
      const after = row.after || {};
      const parts = [];
      if (before.active !== after.active) parts.push(after.active ? `Switched ${who} on` : `Switched ${who} off`);
      if (before.role !== after.role) parts.push(`Changed ${who}'s role from ${roleWord(before.role)} to ${roleWord(after.role)}`);
      if (String(before.godownId || "") !== String(after.godownId || "")) parts.push(`Moved ${who} to another kitchen`);
      if (before.name !== after.name || before.email !== after.email || before.phone !== after.phone) parts.push(`Changed ${who}'s details`);
      return parts.length ? parts.join(". ") : `Updated ${who}`;
    }
    default: return `${row.action} ${who}`;
  }
};

/** A feature-switch change (FeatureFlagAudit): which switches went on or off, and for whom. */
export const featureAuditSummary = (row, targetLabel) => {
  const scope = row.scope === "global" ? "everyone" : targetLabel || row.targetId || row.scope;
  const on = (row.changes || []).filter((c) => c.next === true).map((c) => c.key);
  const off = (row.changes || []).filter((c) => c.next === false).map((c) => c.key);
  const cleared = (row.changes || []).filter((c) => c.next === null).map((c) => c.key);
  return `${list([on.length ? `Switched on ${list(on)}` : "", off.length ? `${on.length ? "switched off" : "Switched off"} ${list(off)}` : "", cleared.length ? `${on.length || off.length ? "reset" : "Reset"} ${list(cleared)}` : ""])} for ${scope}`;
};

const ORDER_EVENT_TEXT = {
  raised: (e, o) => `Raised ${o}${e.kitchen ? ` for ${e.kitchen}` : ""}`,
  joined: (e, o) => `${e.kitchen || "A kitchen"} joined ${o}`,
  edited: (e, o) => `${e.kitchen || "A kitchen"} changed its items on ${o}`,
  left: (e, o) => `${e.kitchen || "A kitchen"} left ${o}`,
  approved: (e, o) => (e.kitchen ? `Approved ${e.kitchen}'s items on ${o}` : `Approved the whole of ${o}`),
  rejected: (e, o) => `Rejected ${e.kitchen ? `${e.kitchen}'s ` : ""}items on ${o}${e.note ? `: ${e.note}` : ""}`,
  quantity_changed: (e, o) => `Changed a quantity for ${e.kitchen || "a kitchen"} on ${o}`,
  items_changed: (e, o) => `Changed ${e.kitchen || "a kitchen"}'s items on ${o}`,
  closing_time_changed: (e, o) => `Moved the closing time of ${o}`,
  purchase_updated: (e, o) => `Updated the purchase details of ${o}${e.note ? `: ${e.note}` : ""}`,
  status_changed: (e, o) => (e.toStatus === "cancelled" ? `Cancelled ${o}${e.note ? `: ${e.note}` : ""}` : e.toStatus === "ordered" ? `Placed ${o} with the supplier` : e.toStatus === "closed" ? `Closed ${o} to new items` : `Moved ${o} to ${e.toStatus}`),
  dispatched: (e, o) => `Dispatched items on ${o} to ${e.kitchen || "a kitchen"}`,
  received: (e, o) => `${e.kitchen || "A kitchen"} received items on ${o}`,
  problem_raised: (e, o) => `${e.kitchen || "A kitchen"} reported a delivery problem on ${o}`,
  problem_settled: (e, o) => `Settled ${e.kitchen ? `${e.kitchen}'s ` : "a "}delivery problem on ${o}`,
  lines_closed: (e, o) => `Closed items on ${o} that were not delivered to ${e.kitchen || "a kitchen"}`,
  completed: (e, o) => `Marked ${o} complete${e.note ? ` (${e.note})` : ""}`,
};
/** One entry of a shared order's history, as a sentence. `event.kitchen` is the kitchen's name when the event is about one. */
export const orderEventSummary = (event, orderNo) => (ORDER_EVENT_TEXT[event.action] || ((e, o) => `${e.action} on ${o}`))(event, orderNo);

/** One step of an issue's trail. */
export const issueStepSummary = (step, issue) => {
  const what = `Issue #${issue.number} (${issue.category}${issue.equipmentName ? ` · ${issue.equipmentName}` : ""})`;
  if (step.action === "raised") return `${issue.kitchenName || "A kitchen"} raised ${what}`;
  if (step.action === "acknowledged") return `Started looking at ${what}`;
  return `Answered ${what}${step.note ? `: ${step.note}` : ""}`;
};

/** A manual stock adjustment (StockAdjustment). */
export const adjustmentSummary = (adj, product, kitchen) => {
  const unit = product?.unit ? ` ${product.unit}` : "";
  const change = adj.changeBaseUnit >= 0 ? `+${qty(adj.changeBaseUnit)}` : `−${qty(Math.abs(adj.changeBaseUnit))}`;
  return `Adjusted ${product?.name || "a product"} at ${kitchen || "a kitchen"}: ${change}${unit} (${qty(adj.qtyBeforeBaseUnit)} → ${qty(adj.qtyAfterBaseUnit)}). Reason: ${adj.reason}`;
};

export const openingBalanceSummary = (row, product, kitchen) =>
  `Recorded the opening balance of ${product?.name || "a product"} at ${kitchen || "a kitchen"}: ${qty(row.quantityBaseUnit)}${product?.unit ? ` ${product.unit}` : ""}. ${row.reason}`;

/** A usage correction the office decided. */
export const correctionSummary = (row, kitchen) => {
  const what = row.kind === "reopen_day" ? `reopening ${row.date}` : row.items?.length === 0 ? `cancelling a usage record of ${row.date}` : `changing a usage record of ${row.date}`;
  return `${row.status === "approved" ? "Approved" : "Rejected"} ${kitchen || "a kitchen"}'s request for ${what}${row.status === "rejected" && row.decisionNote ? `: ${row.decisionNote}` : ""}`;
};

/** A stock transfer: posted, accepted or rejected. */
export const transferSummary = (kind, from, to, itemCount) => {
  const things = `${itemCount} ${itemCount === 1 ? "item" : "items"}`;
  if (kind === "posted") return `Sent a transfer of ${things} from ${from} to ${to}`;
  if (kind === "accepted") return `${to} accepted ${things} from ${from}`;
  return `${to} rejected a transfer of ${things} from ${from}`;
};

const FIELD_WORDS = { name: "the name", pricePerUnit: "the price", defaultThreshold: "the low-stock level", stockGroupId: "the category", unitId: "the unit", packs: "the packs", brand: "the brand", imageUrl: "the photo", itemType: "the item type", kind: "the food facts", allergens: "the allergens", storage: "the storage", expiryRequired: "the expiry rule" };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** A product edit as one sentence: what changed (the price with its old and new value). `existing` is the product before, `update` what was saved. */
export const productChangeSummary = (existing, update) => {
  const name = update?.name || existing?.name || "a product";
  const changed = Object.keys(update || {}).filter((key) => FIELD_WORDS[key] && !same(existing?.[key], update[key]) && !(key === "stockGroupId" || key === "unitId" ? String(existing?.[key]) === String(update[key]) : false));
  const others = changed.filter((key) => key !== "pricePerUnit").map((key) => FIELD_WORDS[key]);
  const sentences = [
    changed.includes("pricePerUnit") ? `Changed the price of ${name} from ₹${qty(existing?.pricePerUnit)} to ₹${qty(update.pricePerUnit)}` : "",
    others.length ? `Changed ${list(others)} of ${name}` : "",
  ].filter(Boolean);
  return sentences.length ? sentences.join(". ") : `Saved ${name} with no visible change`;
};
