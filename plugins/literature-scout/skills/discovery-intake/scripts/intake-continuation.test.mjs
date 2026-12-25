import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import validator from "./intake-continuation.cjs";
import { validateEvent } from "./intake-workflow.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const token = "00000000-0000-4000-8000-000000000001";
const attachmentToken = "00000000-0000-4000-8000-000000000002";
function fixture() {
  const rows = [],
    evidence = [];
  const paper = {
    id: "paper",
    collection_id: "library",
    deleted: false,
    article: { title: "Chemical reasoning" },
    ext_ids: { doi: "10.48550/arxiv.2606.03660" },
    user_data: { tags: ["user-tag"], unread: true },
    list_ids: [],
    files: [],
  };
  const base = {
    schema_version: 1,
    event_id: "import",
    run_id: "run",
    title: paper.article.title,
    keys: ["doi:10.48550/arxiv.2606.03660", "arxiv:2606.03660"],
    status: "outcome_unknown",
    resolves: [],
    pending_files: [],
  };
  const imported = {
    libraryId: "library",
    outcomes: [{ doi: paper.ext_ids.doi, status: "imported", paperIds: ["paper"] }],
  };
  const importPreview = {
    planToken: token,
    libraryId: "library",
    complete: true,
    candidates: [{ doi: paper.ext_ids.doi, existingPaperIds: [], uncertain: false }],
  };
  const pack = (event, proof) => {
    validateEvent(event, proof);
    const content = JSON.stringify(proof),
      sha256 = digest(content),
      proofRow = {
        path: "/private/" + event.event_id + "-proof.json",
        content,
        sha256,
        byte_length: Buffer.byteLength(content),
      };
    const bound = { ...event, evidence_path: proofRow.path, evidence_sha256: sha256 };
    const eventContent = JSON.stringify(bound);
    return {
      row: {
        event_id: event.event_id,
        content: eventContent,
        sha256: digest(eventContent),
        path: "/private/" + event.event_id + ".json",
        status: event.status,
        run_id: event.run_id,
      },
      proofRow,
      event: bound,
    };
  };
  const append = (packed) => {
    validator.validateAppend([...rows, packed.row], [...evidence, packed.proofRow], [packed.event.event_id], digest);
    rows.push(packed.row);
    evidence.push(packed.proofRow);
    return packed;
  };
  const root = append(pack(base, importPreview));
  const next = (parent, operation, eventId, proof, resolves) =>
    pack(
      {
        ...base,
        schema_version: 2,
        event_id: eventId,
        status: operation === "complete_save" ? "saved" : "outcome_unknown",
        operation,
        record_id: "paper",
        library_id: "library",
        continuation: { event_id: parent.event.event_id, event_sha256: parent.row.sha256 },
        resolves,
        ...(operation === "complete_save" ? { intake_tag: "reading-list" } : {}),
      },
      proof,
    );
  const tagged = { ...paper, user_data: { ...paper.user_data, tags: ["user-tag", "reading-list"] } };
  const tagPreview = {
    planToken: token,
    libraryId: "library",
    action: { kind: "add-tags", paperId: "paper", tags: ["reading-list"] },
    before: { lists: null, papers: [paper] },
    expected: { lists: null, papers: [tagged] },
  };
  const tagProof = { preview: tagPreview, prior_receipt: imported, paper };
  const tag = () => next(root, "add_intake_tag", "tag", tagProof, []);
  const tagReceipt = {
    status: "verified",
    libraryId: "library",
    action: tagPreview.action,
    before: tagPreview.before,
    expected: tagPreview.expected,
    after: { lists: null, papers: [tagged] },
    paperOutcomes: [{ paperId: "paper", status: "verified" }],
  };
  const attachPreview = {
    planToken: attachmentToken,
    input: {
      libraryId: "library",
      paperId: "paper",
      primaryPolicy: "require-missing",
      role: "primary",
      version: "preprint",
      mediaType: "pdf",
      identity: { doi: paper.ext_ids.doi, confirmed: true },
    },
    local: { sha256: "a".repeat(64), bytes: 100 },
    blockedReason: null,
  };
  const attach = (parent) =>
    next(parent, "attach_document", "attach", { preview: attachPreview, prior_receipt: tagReceipt, paper: tagged }, []);
  const attached = {
    ...tagged,
    files: [{ sha256: "a".repeat(64), size: 100, type: "article" }],
    primary_file_hash: "a".repeat(64),
  };
  const attachmentReceipt = {
    planToken: attachmentToken,
    libraryId: "library",
    paperId: "paper",
    doi: paper.ext_ids.doi,
    sha256: "a".repeat(64),
    bytes: 100,
    role: "primary",
    version: "preprint",
    status: "verified",
    stage: "finished",
    downloadEquivalent: true,
    verifiedDescriptors: attached.files,
    verifiedPrimaryHash: attached.primary_file_hash,
    uploadId: "known-upload",
  };
  return {
    rows,
    evidence,
    pack,
    append,
    next,
    root,
    tag,
    tagProof,
    tagged,
    tagPreview,
    tagReceipt,
    attach,
    attachPreview,
    attached,
    attachmentReceipt,
  };
}

test("verified import -> tag -> attachment -> saved closes every checkpoint without reimport", () => {
  const f = fixture(),
    tag = f.append(f.tag()),
    attachment = f.append(f.attach(tag));
  const saved = f.next(
    attachment,
    "complete_save",
    "saved",
    { preview: f.attachPreview, prior_receipt: f.attachmentReceipt, paper: f.attached },
    ["import", "tag", "attach"],
  );
  f.append(saved);
  assert.equal(f.rows.length, 4);
  assert.throws(
    () => f.append(f.pack({ ...f.root.event, event_id: "second-import" }, JSON.parse(f.evidence[0].content))),
    /identity_conflict/,
  );
});
test("bibliographic-only completion is possible after a verified intake tag", () => {
  const f = fixture(),
    tag = f.append(f.tag());
  const done = f.next(
    tag,
    "complete_save",
    "saved",
    { preview: f.tagPreview, prior_receipt: f.tagReceipt, paper: f.tagged },
    ["import", "tag"],
  );
  f.append(done);
  assert.equal(f.rows.length, 3);
});
test("known pending upload permits resume of exactly that plan, not retransmission", () => {
  const f = fixture(),
    tag = f.append(f.tag()),
    attach = f.append(f.attach(tag));
  const pending = {
    ...f.attachmentReceipt,
    status: "pending",
    stage: "pending",
    downloadEquivalent: false,
    verifiedDescriptors: null,
    verifiedPrimaryHash: null,
  };
  const resumed = f.next(
    attach,
    "resume_attachment",
    "resume",
    { preview: f.attachPreview, prior_receipt: pending, paper: f.tagged },
    [],
  );
  f.append(resumed);
  const saved = f.next(
    resumed,
    "complete_save",
    "saved",
    { preview: f.attachPreview, prior_receipt: f.attachmentReceipt, paper: f.attached },
    ["import", "tag", "attach", "resume"],
  );
  f.append(saved);
  assert.equal(f.rows.length, 5);
});
test("a consumed parent cannot fork or replay another tag checkpoint", () => {
  const f = fixture();
  f.append(f.tag());
  const other = f.next(f.root, "add_intake_tag", "competing-tag", f.tagProof, []);
  assert.throws(() => f.append(other), /fork_conflict/);
});
test("attachment cannot start after an untagged readback or an unknown tagging outcome", () => {
  for (const mutate of [
    (x) => {
      x.proof.paper.user_data.tags = [];
    },
    (x) => {
      x.proof.prior_receipt.status = "outcome-unknown";
    },
    (x) => {
      x.proof.preview.input.primaryPolicy = "replace-exact-previewed";
    },
  ]) {
    const f = fixture(),
      tag = f.append(f.tag()),
      attach = f.attach(tag),
      x = { event: JSON.parse(attach.row.content), proof: JSON.parse(attach.proofRow.content) };
    mutate(x);
    assert.throws(() => f.append(f.pack(x.event, x.proof)), /continuation_/);
  }
});
test("an upload with an unknown outcome or no upload id cannot be resumed", () => {
  for (const changes of [{ status: "outcome-unknown" }, { uploadId: null }]) {
    const f = fixture(),
      tag = f.append(f.tag()),
      attach = f.append(f.attach(tag));
    const receipt = {
      ...f.attachmentReceipt,
      status: "pending",
      stage: "pending",
      downloadEquivalent: false,
      ...changes,
    };
    const resumed = f.next(
      attach,
      "resume_attachment",
      "resume",
      { preview: f.attachPreview, prior_receipt: receipt, paper: f.tagged },
      [],
    );
    assert.throws(() => f.append(resumed), /continuation_/);
  }
});
test("completion requires verified file receipt and full chain, not only record existence", () => {
  for (const mutate of [
    (x) => {
      x.proof.prior_receipt.status = "outcome-unknown";
    },
    (x) => {
      x.proof.prior_receipt.downloadEquivalent = false;
    },
    (x) => {
      x.proof.paper.files = x.proof.prior_receipt.verifiedDescriptors = [];
      x.proof.paper.primary_file_hash = x.proof.prior_receipt.verifiedPrimaryHash = null;
    },
  ]) {
    const f = fixture(),
      tag = f.append(f.tag()),
      attach = f.append(f.attach(tag));
    const saved = f.next(
      attach,
      "complete_save",
      "saved",
      { preview: f.attachPreview, prior_receipt: f.attachmentReceipt, paper: f.attached },
      ["import", "tag", "attach"],
    );
    const x = { event: JSON.parse(saved.row.content), proof: JSON.parse(saved.proofRow.content) };
    mutate(x);
    assert.throws(() => f.append(f.pack(x.event, x.proof)), /continuation_/);
  }
});
