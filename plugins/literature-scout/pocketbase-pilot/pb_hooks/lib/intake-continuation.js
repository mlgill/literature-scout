// Identical dependency-free validator is deployed to PocketBase. No provider
// writes or inferred defaults. Continuations authorize a NEW step, never replay.
const need = (ok, code) => {
  if (!ok) throw new Error(code);
};
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const id = (value) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const sha = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const token = (value) =>
  typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const ordered = (value) =>
  Array.isArray(value)
    ? value.map(ordered)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, ordered(value[key])])
        )
      : value;
const same = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
const asciiLower = (value) => value.replace(/[A-Z]/g, (c) => c.toLowerCase());
const doi = (value) => (typeof value === "string" && /^10\.\d{4,9}\/\S+$/.test(value) ? asciiLower(value) : null);
const identityKeys = (keys) =>
  [
    ...new Set(
      keys.flatMap((key) => {
        if (typeof key !== "string") return [];
        if (key.startsWith("doi:")) {
          const value = doi(key.slice(4));
          if (value === null) return [];
          return value.startsWith("10.48550/arxiv.")
            ? ["doi:" + value, "arxiv:" + value.slice("10.48550/arxiv.".length).replace(/v\d+$/, "")]
            : ["doi:" + value];
        }
        return key.startsWith("arxiv:") ? [key.replace(/v\d+$/, "").toLowerCase()] : [];
      })
    ),
  ].sort();
const overlaps = (a, b) => identityKeys(a.keys).some((key) => identityKeys(b.keys).includes(key));
const paperKeys = (paper) =>
  identityKeys([
    ...(typeof paper.ext_ids?.doi === "string" ? ["doi:" + paper.ext_ids.doi] : []),
    ...(typeof paper.ext_ids?.arxiv === "string" ? ["arxiv:" + paper.ext_ids.arxiv] : []),
  ]);
const intakeTagged = (paper) => Array.isArray(paper.user_data?.tags) && paper.user_data.tags.includes("reading-list");
function exactPaper(event, paper) {
  need(
    paper &&
      paper.deleted === false &&
      paper.id === event.record_id &&
      paper.collection_id === event.library_id &&
      Array.isArray(paper.files) &&
      paperKeys(paper).some((key) => identityKeys(event.keys).includes(key)),
    "continuation_paper_mismatch"
  );
}
function tagPreview(event, preview) {
  need(
    preview.libraryId === event.library_id &&
      preview.action?.kind === "add-tags" &&
      preview.action.paperId === event.record_id &&
      same(preview.action.tags, ["reading-list"]) &&
      preview.before?.papers?.length === 1 &&
      preview.expected?.papers?.length === 1,
    "continuation_tag_scope_mismatch"
  );
  exactPaper(event, preview.before.papers[0]);
  exactPaper(event, preview.expected.papers[0]);
  need(intakeTagged(preview.expected.papers[0]), "continuation_tag_scope_mismatch");
}
function attachmentPreview(event, preview) {
  const input = preview.input;
  need(
    input &&
      input.libraryId === event.library_id &&
      input.paperId === event.record_id &&
      input.primaryPolicy === "require-missing" &&
      ["primary", "supplement"].includes(input.role) &&
      (input.role === "supplement" ? input.version === "supplement" : input.mediaType === "pdf") &&
      input.identity?.confirmed === true &&
      doi(input.identity.doi) !== null &&
      identityKeys(event.keys).includes("doi:" + doi(input.identity.doi)) &&
      sha(preview.local?.sha256) &&
      Number.isSafeInteger(preview.local?.bytes) &&
      preview.local.bytes > 0 &&
      preview.blockedReason === null,
    "continuation_attachment_scope_mismatch"
  );
}
function validateEvidence(event, evidence) {
  if (event.schema_version === 1) {
    need(!own(event, "continuation") && !own(event, "operation"), "continuation_requires_schema_2");
    return;
  }
  const completed = event.operation === "complete_save";
  need(
    event.schema_version === 2 &&
      (completed ? event.status === "saved" : event.status === "outcome_unknown" && event.resolves.length === 0) &&
      ["add_intake_tag", "attach_document", "resume_attachment", "complete_save"].includes(event.operation) &&
      id(event.record_id) &&
      id(event.library_id),
    "invalid_continuation_event"
  );
  const parent = event.continuation;
  need(
    parent &&
      same(Object.keys(parent).sort(), ["event_id", "event_sha256"]) &&
      id(parent.event_id) &&
      parent.event_id !== event.event_id &&
      sha(parent.event_sha256),
    "invalid_continuation_parent"
  );
  need(
    evidence &&
      same(Object.keys(evidence).sort(), ["paper", "preview", "prior_receipt"]) &&
      evidence.prior_receipt &&
      evidence.preview &&
      token(evidence.preview.planToken),
    "continuation_evidence_required"
  );
  exactPaper(event, evidence.paper);
  if (completed) {
    need(
      event.intake_tag === "reading-list" && !own(event, "intake_list_id") && intakeTagged(evidence.paper),
      "continuation_intake_tag_required"
    );
  } else if (event.operation === "add_intake_tag") {
    tagPreview(event, evidence.preview);
    need(same(evidence.preview.before.papers[0], evidence.paper), "continuation_preview_readback_changed");
  } else {
    attachmentPreview(event, evidence.preview);
    need(intakeTagged(evidence.paper), "continuation_intake_tag_required");
  }
}
function validatePrior(event, evidence, parent, parentEvidence) {
  const receipt = evidence.prior_receipt;
  if (parent.schema_version === 1) {
    // Narrow compatibility path for the immutable import-only checkpoint that
    // exposed this bug. Arbitrary legacy unknown writes cannot be continued.
    const candidate = parentEvidence.candidates?.[0];
    need(
      parent.status === "outcome_unknown" &&
        event.operation === "add_intake_tag" &&
        parentEvidence.complete === true &&
        token(parentEvidence.planToken) &&
        parentEvidence.libraryId === event.library_id &&
        parentEvidence.candidates?.length === 1 &&
        candidate.uncertain === false &&
        Array.isArray(candidate.existingPaperIds) &&
        candidate.existingPaperIds.length === 0 &&
        doi(candidate.doi) !== null &&
        identityKeys(event.keys).includes("doi:" + doi(candidate.doi)),
      "continuation_import_preview_required"
    );
    need(
      receipt.libraryId === event.library_id &&
        receipt.outcomes?.length === 1 &&
        receipt.outcomes[0].status === "imported" &&
        doi(receipt.outcomes[0].doi) === doi(candidate.doi) &&
        same(receipt.outcomes[0].paperIds, [event.record_id]),
      "continuation_import_receipt_required"
    );
    return;
  }
  need(
    parent.schema_version === 2 && parent.record_id === event.record_id && parent.library_id === event.library_id,
    "continuation_record_changed"
  );
  const preview = parentEvidence.preview;
  if (event.operation === "complete_save")
    need(same(evidence.preview, preview), "continuation_completion_preview_mismatch");
  if (parent.operation === "add_intake_tag") {
    need(
      ["attach_document", "complete_save"].includes(event.operation) &&
        receipt.status === "verified" &&
        receipt.libraryId === event.library_id &&
        same(receipt.action, preview.action) &&
        same(receipt.before, preview.before) &&
        same(receipt.expected, preview.expected) &&
        receipt.after?.papers?.length === 1 &&
        receipt.paperOutcomes?.length === 1 &&
        receipt.paperOutcomes[0].paperId === event.record_id &&
        ["verified", "unchanged"].includes(receipt.paperOutcomes[0].status),
      "continuation_tag_receipt_required"
    );
    exactPaper(event, receipt.after.papers[0]);
    need(
      intakeTagged(receipt.after.papers[0]) && same(receipt.after.papers[0], evidence.paper),
      "continuation_tag_readback_changed"
    );
    return;
  }
  need(["attach_document", "resume_attachment"].includes(parent.operation), "continuation_prior_operation_invalid");
  need(
    receipt.planToken === preview.planToken &&
      receipt.libraryId === event.library_id &&
      receipt.paperId === event.record_id &&
      receipt.sha256 === preview.local.sha256 &&
      receipt.bytes === preview.local.bytes &&
      receipt.role === preview.input.role &&
      receipt.version === preview.input.version &&
      doi(receipt.doi) === doi(preview.input.identity.doi),
    "continuation_attachment_receipt_mismatch"
  );
  if (event.operation === "resume_attachment") {
    need(
      receipt.status === "pending" &&
        receipt.stage === "pending" &&
        id(receipt.uploadId) &&
        receipt.downloadEquivalent === false &&
        same(evidence.preview, preview),
      "continuation_resume_requires_known_pending_plan"
    );
    return;
  }
  need(
    ["attach_document", "complete_save"].includes(event.operation) &&
      receipt.status === "verified" &&
      receipt.stage === "finished" &&
      receipt.downloadEquivalent === true &&
      same(receipt.verifiedDescriptors, evidence.paper.files) &&
      receipt.verifiedPrimaryHash ===
        (own(evidence.paper, "primary_file_hash") ? evidence.paper.primary_file_hash : null),
    "continuation_verified_attachment_required"
  );
  if (event.operation === "attach_document")
    need(evidence.preview.local.sha256 !== preview.local.sha256, "continuation_cannot_repeat_attachment");
}
function validateRows(rows, evidenceRows, digest) {
  const byId = new Map(),
    proofs = new Map(),
    children = new Map();
  for (const proof of evidenceRows) {
    need(digest(proof.content) === proof.sha256, "continuation_evidence_hash_mismatch");
    proofs.set(proof.sha256, proof.content);
  }
  for (const row of rows) {
    need(digest(row.content) === row.sha256, "continuation_event_hash_mismatch");
    const event = JSON.parse(row.content);
    need(!byId.has(event.event_id), "continuation_duplicate_event");
    byId.set(event.event_id, { row, event });
  }
  const ancestors = new Map();
  for (const { row, event } of byId.values()) {
    need(proofs.has(event.evidence_sha256), "continuation_evidence_missing");
    const proof = JSON.parse(proofs.get(event.evidence_sha256));
    validateEvidence(event, proof);
    if (event.schema_version !== 2) continue;
    const parent = byId.get(event.continuation.event_id);
    need(
      parent &&
        parent.row.sha256 === event.continuation.event_sha256 &&
        parent.event.status === "outcome_unknown" &&
        parent.event.run_id === event.run_id &&
        same(identityKeys(parent.event.keys), identityKeys(event.keys)),
      "continuation_parent_mismatch"
    );
    need(!children.has(parent.event.event_id), "continuation_fork_conflict");
    children.set(parent.event.event_id, row.event_id);
    need(proofs.has(parent.event.evidence_sha256), "continuation_evidence_missing");
    validatePrior(event, proof, parent.event, JSON.parse(proofs.get(parent.event.evidence_sha256)));
    const chain = [],
      seen = new Set([event.event_id]);
    let next = parent;
    while (next) {
      need(!seen.has(next.event.event_id), "continuation_cycle");
      seen.add(next.event.event_id);
      chain.push(next.event.event_id);
      if (next.event.schema_version !== 2) break;
      next = byId.get(next.event.continuation.event_id);
      need(next, "continuation_parent_missing");
    }
    ancestors.set(event.event_id, chain);
  }
  // Closing a chain must resolve the entire chain, never only the first import.
  for (const { event } of byId.values())
    if (event.status === "saved") {
      if (event.schema_version === 2)
        need(
          same([...event.resolves].sort(), [...ancestors.get(event.event_id)].sort()),
          "continuation_incomplete_resolution"
        );
      for (const id of event.resolves) {
        const chain = ancestors.get(id);
        if (chain) {
          need(event.schema_version === 2, "continuation_completion_requires_schema_2");
          need(
            chain.every((parentId) => event.resolves.includes(parentId)),
            "continuation_incomplete_resolution"
          );
        }
      }
      for (const [childId, chain] of ancestors)
        if (childId !== event.event_id && chain.some((id) => event.resolves.includes(id))) {
          need(event.resolves.includes(childId), "continuation_incomplete_resolution");
        }
    }
  return { byId, ancestors };
}
function validateAppend(rows, evidenceRows, newIds, digest) {
  const { byId, ancestors } = validateRows(rows, evidenceRows, digest);
  const events = [...byId.values()].map((value) => value.event);
  const resolved = new Set(events.filter((event) => event.status === "saved").flatMap((event) => event.resolves));
  for (const event of events)
    if (newIds.includes(event.event_id) && event.status === "outcome_unknown") {
      const allowed = event.schema_version === 2 ? ancestors.get(event.event_id) : [];
      if (event.schema_version === 2) {
        need(!newIds.includes(event.continuation.event_id), "continuation_parent_must_be_durable");
        need(
          allowed.every((id) => !resolved.has(id)),
          "continuation_parent_already_resolved"
        );
      }
      const blockers = events.filter(
        (other) =>
          other.event_id !== event.event_id &&
          !allowed.includes(other.event_id) &&
          (other.status === "saved" ||
            other.status === "dismissed" ||
            (["pending", "outcome_unknown"].includes(other.status) && !resolved.has(other.event_id)))
      );
      need(!blockers.some((other) => overlaps(other, event)), "intake_identity_conflict");
    }
}
module.exports = { validateEvidence, validateRows, validateAppend };
