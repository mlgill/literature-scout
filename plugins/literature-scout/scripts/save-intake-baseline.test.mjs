import test from "node:test";
import assert from "node:assert/strict";
import { baseline } from "./save-intake-baseline.mjs";
const manifest = {
  complete: true,
  memberCount: 1,
  exportedCount: 1,
  libraryId: "library",
  list: { id: "intake" },
  records: [{ id: "p" }],
};
const pass = {
  observed_at: "2026-10-04T12:00:00Z",
  papers: [
    {
      id: "p",
      collection_id: "library",
      deleted: false,
      list_ids: ["intake", "preserve"],
      user_data: { tags: ["reading-list", "llm"], unread: true },
      files: [],
    },
  ],
};
test("exact tags, memberships and available metadata survive without implied preferences", () => {
  const saved = baseline(manifest, pass, structuredClone(pass), "Use this as the starting set.");
  assert.deepEqual(saved.papers, pass.papers);
  assert.equal(saved.tag_assignments, 2);
  assert.equal(saved.member_count, 1);
});
test("missing tags are not silently converted to an empty list", () => {
  const missing = structuredClone(pass);
  delete missing.papers[0].user_data.tags;
  assert.throws(() => baseline(manifest, missing, missing, "accepted"), /explicit_tags_required/);
});
test("tag drift, removed memberships, missing records and partial exports fail closed", () => {
  const drift = structuredClone(pass);
  drift.papers[0].user_data.tags.push("changed");
  assert.throws(() => baseline(manifest, pass, drift, "accepted"), /paper_state_changed/);
  const removed = structuredClone(pass);
  removed.papers[0].list_ids = [];
  assert.throws(() => baseline(manifest, removed, removed, "accepted"), /current_intake_membership/);
  assert.throws(() => baseline(manifest, pass, { ...pass, papers: [] }, "accepted"), /exact_baseline_scope/);
  assert.throws(() => baseline({ ...manifest, complete: false }, pass, pass, "accepted"), /complete_bibliography/);
});
