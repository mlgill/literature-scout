#!/usr/bin/env node
// A read-only batch planner, not a second mutation/receipt engine.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { resolveWorkflowRequest, validateComposition, validateMetadataPolicy } from "./workflow-request.mjs";
import { loadTopicVocabulary, reviewTopicVocabulary } from "./topic-vocabulary.mjs";

const requireValue = (condition, message) => {
  if (!condition) throw new Error(message);
};
const nonempty = (value) => typeof value === "string" && value.trim().length > 0;
const stages = ["metadata", "main_pdf", "text", "topic_tags"];
const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
export const enrichmentFingerprint = (value) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");

/** All freshness and evidence are caller attestations; MCP previews must reread.
 * Checkpoints retain the existing operation receipt, never a reusable write token.
 * An unresolved checkpoint must be reconciled, not removed to trigger a retry.
 */
export function planLibraryEnrichment({
  snapshot,
  request,
  taxonomy,
  checkpoints,
  textAssessments,
  now,
  maxSnapshotAgeMs,
}) {
  requireValue(
    nonempty(snapshot?.libraryId) && Array.isArray(snapshot.papers) && snapshot.complete === true,
    "complete_current_snapshot_required",
  );
  requireValue(Number.isSafeInteger(maxSnapshotAgeMs) && maxSnapshotAgeMs > 0, "explicit_snapshot_age_budget_required");
  const age = Date.parse(now) - Date.parse(snapshot.observationTime);
  requireValue(Number.isFinite(age) && age >= 0 && age <= maxSnapshotAgeMs, "fresh_dated_snapshot_required");
  requireValue(
    request?.libraryId === snapshot.libraryId && Number.isSafeInteger(request.batchSize) && request.batchSize > 0,
    "explicit_library_and_batch_required",
  );
  requireValue(
    request.processing &&
      ["metadata", "main_pdf", "topic_tags", "supplements"].every((k) => typeof request.processing[k] === "boolean") &&
      ["if_needed", "skip"].includes(request.processing.ocr),
    "explicit_processing_required",
  );
  validateMetadataPolicy(request.metadata);
  requireValue(request.processing.supplements === false, "supplements_require_separate_workflow");
  requireValue(Array.isArray(checkpoints) && Array.isArray(textAssessments), "explicit_evidence_arrays_required");
  requireValue(
    Array.isArray(taxonomy) &&
      taxonomy.every((t) => nonempty(t.name) && t.kind === "topic" && nonempty(t.include) && nonempty(t.exclude)) &&
      new Set(taxonomy.map((t) => t.name)).size === taxonomy.length,
    "current_defined_taxonomy_required",
  );
  const paperIds = snapshot.papers.map((p) => p.id);
  requireValue(paperIds.every(nonempty) && new Set(paperIds).size === paperIds.length, "unique_record_ids_required");
  requireValue(
    snapshot.papers.every(
      (p) =>
        p.collection_id === snapshot.libraryId &&
        p.deleted !== true &&
        Array.isArray(p.list_ids) &&
        Array.isArray(p.files),
    ),
    "full_active_record_snapshots_required",
  );
  let selected;
  if (request.scope?.kind === "records") {
    const ids = request.scope.recordIds;
    requireValue(
      Array.isArray(ids) && ids.length > 0 && ids.every(nonempty) && new Set(ids).size === ids.length,
      "explicit_unique_record_scope_required",
    );
    requireValue(
      ids.every((id) => paperIds.includes(id)),
      "selected_record_missing_from_snapshot",
    );
    selected = ids.map((id) => snapshot.papers.find((p) => p.id === id));
  } else {
    requireValue(
      request.scope?.kind === "list" && nonempty(request.scope.listId),
      "explicit_records_or_list_scope_required",
    );
    requireValue(
      snapshot.listsComplete === true && Array.isArray(snapshot.lists),
      "complete_ordinary_list_inventory_required",
    );
    const lists = snapshot.lists.filter(
      (l) =>
        l.id === request.scope.listId &&
        l.collection_id === snapshot.libraryId &&
        l.deleted === false &&
        !Object.hasOwn(l, "query"),
    );
    requireValue(lists.length === 1, "active_ordinary_list_required_resolve_smart_lists_to_record_ids");
    selected = snapshot.papers.filter((p) => p.list_ids.includes(request.scope.listId));
  }
  const checkpointKeys = new Set();
  for (const row of checkpoints) {
    requireValue(
      row.libraryId === snapshot.libraryId &&
        nonempty(row.recordId) &&
        stages.includes(row.stage) &&
        ["verified", "pending", "unknown"].includes(row.status),
      "invalid_checkpoint",
    );
    const key = JSON.stringify([row.recordId, row.stage]);
    requireValue(!checkpointKeys.has(key), "duplicate_stage_checkpoint");
    checkpointKeys.add(key);
    requireValue(nonempty(row.receiptReference), "existing_receipt_reference_required");
    if (row.status === "verified")
      requireValue(/^[a-f0-9]{64}$/.test(row.fingerprint), "verified_fingerprint_required");
  }
  const assessmentKeys = new Set();
  for (const row of textAssessments) {
    requireValue(
      row.libraryId === snapshot.libraryId &&
        nonempty(row.recordId) &&
        /^[a-f0-9]{64}$/.test(row.sha256) &&
        ["usable", "needs_ocr", "uncertain"].includes(row.status) &&
        nonempty(row.evidenceReference),
      "invalid_text_assessment",
    );
    const key = JSON.stringify([row.recordId, row.sha256]);
    requireValue(!assessmentKeys.has(key), "duplicate_text_assessment");
    assessmentKeys.add(key);
  }
  const taxonomyFingerprint = enrichmentFingerprint([...taxonomy].sort((a, b) => a.name.localeCompare(b.name)));
  const evaluated = selected.map((paper) => {
    const fingerprint = enrichmentFingerprint(paper);
    const tasks = stages.map((stage) => {
      const stageFingerprint =
        stage === "topic_tags"
          ? enrichmentFingerprint({ fingerprint, taxonomyFingerprint })
          : stage === "metadata"
            ? enrichmentFingerprint({ fingerprint, metadata: request.metadata })
            : fingerprint;
      const checkpoint = checkpoints.find((row) => row.recordId === paper.id && row.stage === stage);
      const base = { stage, fingerprint: stageFingerprint };
      const enabled = stage === "text" ? request.processing.ocr === "if_needed" : request.processing[stage];
      // Uncertain prior writes still block the record when this request omits a stage.
      if (!enabled && (!checkpoint || checkpoint.status === "verified"))
        return { ...base, status: "not_requested", action: "none" };
      if (checkpoint) {
        if (checkpoint.status !== "verified")
          return {
            ...base,
            status: checkpoint.status,
            action: "reconcile_existing_receipt",
            receiptReference: checkpoint.receiptReference,
          };
        if (checkpoint.fingerprint === stageFingerprint)
          return { ...base, status: "verified", action: "none", receiptReference: checkpoint.receiptReference };
        // Changed record/taxonomy requires read-only revalidation, never replay.
        return {
          ...base,
          status: "pending",
          action: "revalidate_previous_result",
          receiptReference: checkpoint.receiptReference,
        };
      }
      if (stage === "metadata")
        return {
          ...base,
          status: "proposed",
          action: "verify_metadata_then_preview_supported_repairs",
          tools: ["get_paper", "preview_organization_change"],
          fields: [...request.metadata.fields],
          sourceOrder: [...request.metadata.source_order],
          reviewMissingAndSuspectExistingValues: true,
          correctionRequires: "same_work_version_field_evidence",
          sourceFailureOutcome: "unavailable_not_absent",
        };
      if (stage === "topic_tags")
        return {
          ...base,
          status: "proposed",
          action: "review_topics_then_preview_additive_tags",
          tools: ["preview_organization_change"],
          allowedTags: structuredClone(taxonomy),
          preserveExistingTags: true,
        };
      const primary = paper.primary_file_hash;
      const file = typeof primary === "string" ? paper.files.find((f) => f.sha256 === primary) : null;
      if (stage === "main_pdf") {
        if (!Object.hasOwn(paper, "primary_file_hash") && paper.files.length === 0)
          return {
            ...base,
            status: "proposed",
            action: "inspect_document_inventory_then_acquire_if_missing",
            tools: [
              "list_documents",
              "discover_document_sources",
              "preview_document_acquisition",
              "preview_document_attachment",
            ],
            supplements: false,
            purchaseAllowed: false,
            attachmentPolicy: "preserve-existing-primary",
            unavailableOutcome: "main_pdf_pending",
          };
        if (
          !Object.hasOwn(paper, "primary_file_hash") ||
          (primary !== null && !(typeof primary === "string" && /^[a-f0-9]{64}$/.test(primary)))
        )
          return {
            ...base,
            status: "unknown",
            action: "reconcile_primary_file_inventory",
            tools: ["list_documents"],
            readOnly: true,
          };
        if (file)
          return {
            ...base,
            status: "proposed",
            action: "verify_existing_main_document_identity",
            tools: ["list_documents", "download_document"],
            sha256: primary,
          };
        if (primary)
          return {
            ...base,
            status: "unknown",
            action: "reconcile_primary_file_inventory",
            tools: ["list_documents"],
            readOnly: true,
          };
        if (paper.files.length)
          return {
            ...base,
            status: "unknown",
            action: "inspect_document_roles_before_acquisition",
            tools: ["list_documents"],
            readOnly: true,
          };
        return {
          ...base,
          status: "proposed",
          action: "acquire_inspect_prepare_then_preview_main_attachment",
          tools: ["discover_document_sources", "preview_document_acquisition", "preview_document_attachment"],
          supplements: false,
          purchaseAllowed: false,
          attachmentPolicy: "preserve-existing-primary",
          unavailableOutcome: "main_pdf_pending",
        };
      }
      if (!file) return { ...base, status: "pending", action: "await_verified_main_pdf" };
      const assessment = textAssessments.find((row) => row.recordId === paper.id && row.sha256 === primary);
      if (!assessment)
        return {
          ...base,
          status: "proposed",
          action: "inspect_page_text_and_visually_review_gaps",
          helper: "nitro-ocr inspect",
          sha256: primary,
        };
      if (assessment.status === "usable")
        return {
          ...base,
          status: "verified",
          action: "none",
          evidenceReference: assessment.evidenceReference,
          sha256: primary,
        };
      if (assessment.status === "uncertain")
        return {
          ...base,
          status: "pending",
          action: "review_sparse_or_garbled_text_without_automatic_ocr",
          sha256: primary,
        };
      return {
        ...base,
        status: "pending",
        action: "request_exact_attachment_replacement_approval",
        sha256: primary,
        reason:
          "Existing attachments and external annotations must be preserved. OCR may be prepared locally, but replacement needs a separate exact preview and approval.",
        helper: "nitro-ocr",
        replacementAuthorized: false,
      };
    });
    const unresolved = tasks.some((t) => t.action === "reconcile_existing_receipt");
    return {
      recordId: paper.id,
      fingerprint,
      preserveSnapshot: structuredClone(paper),
      tasks,
      writeGate: unresolved
        ? "reconcile_before_any_write"
        : tasks.some((t) => t.status === "unknown")
          ? "inspect_inventory_before_any_write"
          : "existing_guarded_preview_and_approval",
      complete: tasks.every((t) => ["verified", "not_requested"].includes(t.status)),
    };
  });
  const unfinished = evaluated.filter((p) => !p.complete);
  const deferred = unfinished.filter(
    (p) =>
      p.writeGate === "reconcile_before_any_write" ||
      p.tasks.every((t) => t.status !== "proposed" && t.action !== "revalidate_previous_result" && t.readOnly !== true),
  );
  const eligible = unfinished.filter((p) => !deferred.includes(p));
  return {
    schemaVersion: 1,
    libraryId: snapshot.libraryId,
    observationTime: snapshot.observationTime,
    scope: structuredClone(request.scope),
    taxonomyFingerprint,
    taxonomy: [...taxonomy],
    selectedRecordIds: selected.map((p) => p.id),
    completedRecordIds: evaluated.filter((p) => p.complete).map((p) => p.recordId),
    batch: eligible.slice(0, request.batchSize),
    deferred,
    remainingRecordIds: eligible.slice(request.batchSize).map((p) => p.recordId),
    networkWrites: false,
    profileWrites: false,
    limitations: [
      "Snapshot freshness and checkpoints are caller-attested; reread exact records through MCP before writes.",
      "Persist existing MCP receipts and a pre-dispatch unknown checkpoint privately; never replay pending or unknown work.",
      "After each verified mutation, refresh the record snapshot and revalidate prior stages before checkpointing their new fingerprints.",
      "No paper deletion, merging, note/read-state changes, membership removal, tag removal, paid acquisition or automatic attachment replacement.",
    ],
  };
}

// Public workflow entrypoint: same settings, processing policy and semantic taxonomy
// as discovery/addition. Destination policy does not move or retag existing records.
export function planMaintenanceRequest({
  settings,
  request,
  skillRoot,
  liveTagInventory,
  snapshot,
  checkpoints,
  textAssessments,
  now,
}) {
  requireValue(request?.kind === "maintenance", "maintenance_request_required");
  requireValue(typeof now === "string" && Number.isFinite(Date.parse(now)), "explicit_current_time_required");
  const resolved = resolveWorkflowRequest(settings, request, now.slice(0, 10));
  const composition = validateComposition(settings);
  const vocabulary = reviewTopicVocabulary(
    loadTopicVocabulary(settings.topic_vocabulary_path, skillRoot),
    liveTagInventory,
  );
  const plan = planLibraryEnrichment({
    snapshot,
    request: {
      libraryId: snapshot.libraryId,
      scope: resolved.effective.scope,
      batchSize: resolved.effective.batch_size,
      processing: resolved.effective.processing,
      metadata: resolved.effective.metadata,
    },
    taxonomy: vocabulary.eligibleTopics,
    checkpoints,
    textAssessments,
    now,
    maxSnapshotAgeMs: composition.maintenance.snapshot_max_age_ms,
  });
  return { ...plan, request: resolved, taxonomyReview: vocabulary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  requireValue(process.argv.length === 3, "usage: library-enrichment.mjs explicit-input.json");
  process.stdout.write(
    JSON.stringify(planMaintenanceRequest(JSON.parse(fs.readFileSync(process.argv[2], "utf8"))), null, 2) + "\n",
  );
}
