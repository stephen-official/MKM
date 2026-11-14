// "Done by admin": work a super admin did for this kitchen (the server flags it on the kitchen's own lists).
// Orders need nothing here: their history already says "Central store ..." for anything the admin side did.

export const DONE_BY_ADMIN = "Done by admin";

/** The quiet label a usage or no-usage card adds to its heading line. Empty when the kitchen did it itself. */
export const adminTag = (entry) => (entry?.doneByAdmin ? ` · ${DONE_BY_ADMIN}` : "");

/** "Sent by admin · Accepted by admin" for a transfer an admin sent or answered for this kitchen; empty otherwise. */
export const transferDoneText = (transfer) => [
  transfer?.createdByAdmin && "Sent by admin",
  transfer?.answeredByAdmin && (transfer.status === "rejected" ? "Rejected by admin" : "Accepted by admin"),
].filter(Boolean).join(" · ");
