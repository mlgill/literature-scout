// Offline packaging of two fresh connector reads. No imports or tag mutations.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
export function baseline(manifest, first, second, acceptance) {
  check(
    manifest.complete === true &&
      manifest.memberCount === manifest.exportedCount &&
      manifest.records.length === manifest.memberCount,
    "complete_bibliography_required",
  );
  check(typeof acceptance === "string" && acceptance.trim(), "explicit_user_acceptance_required");
  const ids = manifest.records.map((p) => p.id).sort();
  check(new Set(ids).size === ids.length, "duplicate_manifest_ids");
  for (const pass of [first, second]) {
    check(
      typeof pass.observed_at === "string" &&
        Number.isFinite(Date.parse(pass.observed_at)) &&
        Array.isArray(pass.papers),
      "dated_live_read_required",
    );
    assert.deepEqual(pass.papers.map((p) => p.id).sort(), ids, "exact_baseline_scope_required");
    for (const paper of pass.papers) {
      check(
        paper.collection_id === manifest.libraryId &&
          paper.deleted === false &&
          paper.list_ids?.includes(manifest.list.id),
        "current_intake_membership_required",
      );
      check(
        Array.isArray(paper.user_data?.tags) && paper.user_data.tags.every((t) => typeof t === "string"),
        "explicit_tags_required",
      );
    }
  }
  const order = (pass) => [...pass.papers].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(order(first), order(second), "paper_state_changed_between_reads");
  return {
    schema_version: 1,
    kind: "user_accepted_first_round",
    accepted_on: second.observed_at.slice(0, 10),
    user_acceptance: acceptance,
    library_id: manifest.libraryId,
    list: manifest.list,
    member_count: ids.length,
    observed_at: second.observed_at,
    verification: { bibliography_complete: true, exact_papers_read_twice: true, tags_present_for_every_paper: true },
    tag_assignments: second.papers.reduce((n, p) => n + p.user_data.tags.length, 0),
    papers: order(second),
    limits: [
      "Connector-projected metadata and attachment descriptors, not PDF bytes or annotation bodies.",
      "Acceptance of this starting set does not mark papers read, rate them, or declare every paper liked.",
      "Restore requires fresh duplicate checks and guarded previews; never blindly reimport the baseline.",
    ],
  };
}
function main() {
  const [manifestPath, firstPath, secondPath, acceptancePath, output, ...extra] = process.argv.slice(2);
  check(
    !extra.length &&
      [manifestPath, firstPath, secondPath, acceptancePath, output].every(
        (p) => typeof p === "string" && path.isAbsolute(p),
      ),
    "five_absolute_paths_required",
  );
  const parent = fs.lstatSync(path.dirname(output));
  check(
    parent.isDirectory() && !parent.isSymbolicLink() && (parent.mode & 0o077) === 0,
    "private_output_parent_required",
  );
  const files = [manifestPath, firstPath, secondPath, acceptancePath].map((p) => ({
    path: p,
    bytes: fs.readFileSync(p),
  }));
  const result = baseline(...files.slice(0, 3).map((f) => JSON.parse(f.bytes)), files[3].bytes.toString("utf8"));
  result.input_bindings = files.map((f) => ({ path: f.path, sha256: digest(f.bytes) }));
  const bytes = JSON.stringify(result, null, 2) + "\n";
  const fd = fs.openSync(output, "wx", 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  assert.equal(digest(fs.readFileSync(output)), digest(bytes));
  console.log(
    JSON.stringify({
      status: "verified",
      member_count: result.member_count,
      tag_assignments: result.tag_assignments,
      sha256: digest(bytes),
      output,
    }),
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch {
    console.error("baseline_verification_failed; inputs retained and no library changes made");
    process.exitCode = 1;
  }
}
