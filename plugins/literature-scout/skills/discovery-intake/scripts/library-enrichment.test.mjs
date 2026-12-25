import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planLibraryEnrichment, planMaintenanceRequest, enrichmentFingerprint } from "./library-enrichment.mjs";
const sha = "a".repeat(64);
function fixture() {
  return {
    snapshot: {
      libraryId: "lib",
      observationTime: "2026-10-05T12:00:00Z",
      complete: true,
      listsComplete: true,
      lists: [{ id: "selected", collection_id: "lib", deleted: false, item_ids: [] }],
      papers: ["p1", "p2", "p3"].map((id, i) => ({
        id,
        collection_id: "lib",
        article: { title: "Paper " + id, authors: ["First", "Last"], abstract: "Existing abstract" },
        ext_ids: {},
        list_ids: i === 2 ? ["other"] : ["selected"],
        files: [{ sha256: sha, file_type: "pdf" }],
        primary_file_hash: sha,
        user_data: { tags: ["reading-list", "existing"], unread: i !== 0, notes: "Keep private notes", rating: 4 },
        annotations: [{ id: "annotation", sha256: sha, note: "Keep comment" }],
      })),
    },
    request: {
      libraryId: "lib",
      scope: { kind: "list", listId: "selected" },
      batchSize: 1,
      metadata: {
        fields: ["authors", "title", "journal", "year", "abstract", "doi"],
        source_order: ["openalex", "scite", "main_pdf"],
      },
      processing: { metadata: true, main_pdf: true, ocr: "if_needed", topic_tags: true, supplements: false },
    },
    taxonomy: [
      { name: "self-attention", kind: "topic", include: "Uses self-attention", exclude: "Not keyword mention" },
    ],
    checkpoints: [],
    textAssessments: [],
    now: "2026-10-05T12:01:00Z",
    maxSnapshotAgeMs: 300000,
  };
}
function completed(input, id) {
  const paper = input.snapshot.papers.find((p) => p.id === id),
    fingerprint = enrichmentFingerprint(paper),
    taxonomyFingerprint = enrichmentFingerprint([...input.taxonomy].sort((a, b) => a.name.localeCompare(b.name)));
  return ["metadata", "main_pdf", "text", "topic_tags"].map((stage) => ({
    libraryId: "lib",
    recordId: id,
    stage,
    status: "verified",
    receiptReference: "private/receipt.json",
    fingerprint:
      stage === "topic_tags"
        ? enrichmentFingerprint({ fingerprint, taxonomyFingerprint })
        : stage === "metadata"
          ? enrichmentFingerprint({ fingerprint, metadata: input.request.metadata })
          : fingerprint,
  }));
}
test("bounded list scope preserves all input bytes and never implies nonempty metadata is verified", () => {
  const input = fixture(),
    before = structuredClone(input),
    plan = planLibraryEnrichment(input);
  assert.deepEqual(input, before);
  assert.deepEqual(plan.selectedRecordIds, ["p1", "p2"]);
  assert.equal(plan.batch.length, 1);
  assert.deepEqual(plan.remainingRecordIds, ["p2"]);
  assert.deepEqual(plan.batch[0].preserveSnapshot, input.snapshot.papers[0]);
  assert.equal(plan.batch[0].tasks[0].status, "proposed");
  assert.equal(plan.batch[0].tasks[0].reviewMissingAndSuspectExistingValues, true);
  assert.equal(plan.networkWrites, false);
  assert.equal(plan.profileWrites, false);
});
test("verified checkpoints advance batch; pending/unknown never replay or starve later papers", () => {
  for (const status of ["pending", "unknown"]) {
    const input = fixture();
    input.checkpoints = [
      { libraryId: "lib", recordId: "p1", stage: "metadata", status, receiptReference: "private/unknown.json" },
    ];
    let plan = planLibraryEnrichment(input);
    assert.deepEqual(
      plan.batch.map((p) => p.recordId),
      ["p2"],
    );
    assert.equal(plan.deferred[0].writeGate, "reconcile_before_any_write");
    assert.equal(plan.deferred[0].tasks[0].action, "reconcile_existing_receipt");
    input.checkpoints = completed(input, "p1");
    plan = planLibraryEnrichment(input);
    assert.deepEqual(plan.completedRecordIds, ["p1"]);
    assert.deepEqual(
      plan.batch.map((p) => p.recordId),
      ["p2"],
    );
  }
});
test("record changes revalidate rather than trust stale verified receipts", () => {
  const input = fixture();
  input.checkpoints = completed(input, "p1");
  input.snapshot.papers[0].user_data.notes = "Changed externally";
  const plan = planLibraryEnrichment(input);
  assert.equal(plan.batch[0].tasks[0].action, "revalidate_previous_result");
  assert.deepEqual(plan.completedRecordIds, []);
});
test("usable text needs no OCR; scanned attachment cannot be silently replaced", () => {
  for (const status of ["usable", "needs_ocr", "uncertain"]) {
    const input = fixture();
    input.textAssessments = [
      { libraryId: "lib", recordId: "p1", sha256: sha, status, evidenceReference: "private/text-report.json" },
    ];
    const stage = planLibraryEnrichment(input).batch[0].tasks[2];
    if (status === "usable") {
      assert.equal(stage.status, "verified");
      assert.equal(stage.action, "none");
    } else if (status === "needs_ocr") {
      assert.equal(stage.action, "request_exact_attachment_replacement_approval");
      assert.equal(stage.replacementAuthorized, false);
    } else assert.equal(stage.action, "review_sparse_or_garbled_text_without_automatic_ocr");
  }
});
test("missing main PDF composes acquisition, ambiguous primary/other files block guessing", () => {
  const input = fixture(),
    paper = input.snapshot.papers[0];
  paper.files = [];
  paper.primary_file_hash = null;
  let plan = planLibraryEnrichment(input);
  assert.equal(plan.batch[0].tasks[1].action, "acquire_inspect_prepare_then_preview_main_attachment");
  assert.equal(plan.batch[0].tasks[1].supplements, false);
  paper.primary_file_hash = sha;
  plan = planLibraryEnrichment(input);
  assert.equal(plan.batch[0].tasks[1].action, "reconcile_primary_file_inventory");
  paper.primary_file_hash = null;
  paper.files = [{ sha256: sha, file_type: "pdf" }];
  plan = planLibraryEnrichment(input);
  assert.equal(plan.batch[0].tasks[1].action, "inspect_document_roles_before_acquisition");
});
test("shared settings and semantic taxonomy adapter stays independent of recurring topics and destinations", (t) => {
  const input = fixture(),
    skillRoot = fileURLToPath(new URL("../", import.meta.url));
  const settings = JSON.parse(fs.readFileSync(new URL("../workflow-settings.example.json", import.meta.url), "utf8"));
  // A user-supplied vocabulary, so replacing the bundled example cannot break this test.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "enrichment-vocabulary-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  settings.topic_vocabulary_path = path.join(dir, "vocabulary.json");
  fs.writeFileSync(
    settings.topic_vocabulary_path,
    JSON.stringify({
      schema_version: 1,
      revision: "fixture-1",
      topics: [
        { name: "topic-a", kind: "topic", include: "Fixture topic A.", exclude: "Incidental mentions." },
        {
          name: "reading-list",
          kind: "workflow-marker",
          include: "Intake marker.",
          exclude: "Never removed by enrichment.",
        },
      ],
      retired: [],
    }),
  );
  const before = structuredClone(settings);
  const request = { kind: "maintenance", scope: { kind: "records", recordIds: ["p2"] }, batch_size: 1 };
  const plan = planMaintenanceRequest({
    settings,
    request,
    skillRoot,
    liveTagInventory: { complete: true, tags: ["reading-list", "topic-a", "undefined-new-tag"] },
    snapshot: input.snapshot,
    checkpoints: [],
    textAssessments: [],
    now: input.now,
  });
  assert.deepEqual(settings, before);
  assert.deepEqual(plan.selectedRecordIds, ["p2"]);
  assert.equal(plan.request.effective.window, null);
  assert.equal(plan.request.persistent_interest_update, false);
  assert.deepEqual(plan.taxonomyReview.unknownLiveTags, ["undefined-new-tag"]);
  assert.equal(
    plan.taxonomy.some((t) => t.name === "reading-list"),
    false,
  );
  assert.ok(plan.taxonomy.every((t) => t.include && t.exclude));
  assert.deepEqual(plan.batch[0].preserveSnapshot.list_ids, ["selected"]);
});
test("provider-shaped absent main hash with empty files proposes inventory then acquisition", () => {
  const input = fixture();
  delete input.snapshot.papers[0].primary_file_hash;
  input.snapshot.papers[0].files = [];
  assert.equal(
    planLibraryEnrichment(input).batch[0].tasks[1].action,
    "inspect_document_inventory_then_acquire_if_missing",
  );
  input.snapshot.papers[0].files = [{ sha256: sha, file_type: "pdf" }];
  const plan = planLibraryEnrichment(input);
  assert.equal(plan.batch[0].writeGate, "inspect_inventory_before_any_write");
  assert.equal(plan.batch[0].tasks[1].readOnly, true);
});
test("unknown/deleted/smart list is not a verified empty ordinary list", () => {
  for (const mutate of [
    (i) => {
      i.request.scope.listId = "nonexistent";
    },
    (i) => {
      i.snapshot.lists[0].deleted = true;
    },
    (i) => {
      i.snapshot.lists[0].query = "tag:foo";
    },
    (i) => {
      delete i.snapshot.listsComplete;
    },
  ]) {
    const input = fixture();
    mutate(input);
    assert.throws(() => planLibraryEnrichment(input));
  }
});
