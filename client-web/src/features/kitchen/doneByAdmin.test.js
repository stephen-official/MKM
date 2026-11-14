import test from "node:test";
import assert from "node:assert/strict";
import { DONE_BY_ADMIN, adminTag, transferDoneText } from "./doneByAdmin.js";

test("adminTag: only a record the admin did carries the label", () => {
  assert.equal(adminTag({ doneByAdmin: true }), ` · ${DONE_BY_ADMIN}`);
  assert.equal(adminTag({ doneByAdmin: false }), "");
  assert.equal(adminTag({}), "");
  assert.equal(adminTag(undefined), "");
});

test("transferDoneText: says who sent and who answered, in the kitchen's words", () => {
  assert.equal(transferDoneText({ createdByAdmin: true, answeredByAdmin: true, status: "accepted" }), "Sent by admin · Accepted by admin");
  assert.equal(transferDoneText({ createdByAdmin: false, answeredByAdmin: true, status: "rejected" }), "Rejected by admin");
  assert.equal(transferDoneText({ createdByAdmin: true, answeredByAdmin: false, status: "pending" }), "Sent by admin");
  assert.equal(transferDoneText({ status: "accepted" }), "");
  assert.equal(transferDoneText(null), "");
});
