#!/usr/bin/env node
// Planning and durable checkpoints. PocketBase state is optional and explicit; no ReadCube writes.
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { pathToFileURL, fileURLToPath } from "node:url";
import { assertDiscoveryWindow, validateDiscovery, readDiscoverySettings } from "./discovery-window.mjs";
import continuation from "./intake-continuation.cjs";
import { resolveWorkflowRequest } from "./workflow-request.mjs";
import { loadTopicVocabulary, reviewTopicVocabulary } from "./topic-vocabulary.mjs";
const skillRoot = fileURLToPath(new URL("..", import.meta.url));
function vocabularyFor(settings, library) {
  const vocabulary = loadTopicVocabulary(settings.topic_vocabulary_path, skillRoot);
  const unknown = library.papers.filter((p) => !Array.isArray(p.user_data?.tags)).map((p) => p.id);
  return {
    sha256: hash(JSON.stringify(vocabulary)),
    review: reviewTopicVocabulary(vocabulary, {
      complete: library.complete === true && unknown.length === 0,
      tags: [...new Set(library.papers.flatMap((p) => (Array.isArray(p.user_data?.tags) ? p.user_data.tags : [])))],
      unknownTagRecordIds: unknown,
    }),
  };
}

const requireValue = (condition, message) => {
  if (!condition) throw new Error(message);
};
const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const hash = (value) => createHash("sha256").update(value).digest("hex");
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
export function doi(value) {
  if (value === null || value === undefined) return null;
  requireValue(typeof value === "string", "invalid_doi");
  return continuation.normalizedDoi(value);
}
export function arxiv(value) {
  if (typeof value !== "string") return null;
  const v = value
    .trim()
    .replace(/^https?:\/\/arxiv\.org\/abs\//i, "")
    .replace(/^arxiv:/i, "")
    .replace(/v\d+$/i, "");
  return /^(\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})$/i.test(v) ? asciiLower(v) : null;
}
export const titleKey = (value) =>
  typeof value === "string"
    ? value
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
    : "";
export function keys(row) {
  const d = doi(row.doi),
    a = arxiv(row.arxiv_id) || (d?.startsWith("10.48550/arxiv.") ? arxiv(d.slice("10.48550/arxiv.".length)) : null);
  return [...(d ? ["doi:" + d] : []), ...(a ? ["arxiv:" + a] : [])];
}
const overlaps = (a, b) => a.some((k) => b.includes(k));
const doiKeys = (ids) => ids.filter((k) => k.startsWith("doi:"));
function sameVersion(a, b) {
  const left = doiKeys(a),
    right = doiKeys(b);
  return left.length && right.length ? left.length === 1 && right.length === 1 && left[0] === right[0] : overlaps(a, b);
}
const eventKeys = (e) => [
  ...new Set(
    e.keys.flatMap((k) =>
      k.startsWith("doi:") ? keys({ doi: k.slice(4) }) : k.startsWith("arxiv:") ? keys({ arxiv_id: k.slice(6) }) : [],
    ),
  ),
];
function paperRow(p) {
  return { doi: p.ext_ids?.doi, arxiv_id: p.ext_ids?.arxiv, title: p.article?.title ?? p.title };
}
function validDate(s) {
  return (
    typeof s === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
export function mergeCandidates(batches) {
  const groups = [];
  for (const batch of batches) {
    requireValue(Array.isArray(batch.candidates) && Array.isArray(batch.source_runs), "invalid_batch");
    for (const row of batch.candidates) {
      requireValue(
        row && typeof row === "object" && typeof row.source === "string" && row.fixture !== true,
        "invalid_candidate",
      );
      const ids = keys(row);
      // Title-only observations stay separate: equal titles can denote distinct versions.
      const matches = groups.filter((g) => overlaps(g.keys, ids));
      const group = matches.length ? matches[0] : { keys: [], observations: [] };
      if (!matches.length) groups.push(group);
      for (const other of matches.slice(1)) {
        group.keys.push(...other.keys);
        group.observations.push(...other.observations);
        groups.splice(groups.indexOf(other), 1);
      }
      group.keys = [...new Set([...group.keys, ...ids])].sort();
      group.observations.push(row);
    }
  }
  return groups;
}
export function prepare({ library, batches, profile, events, start, end, runId, settings, request }) {
  requireValue(request !== undefined, "explicit_workflow_request_required");
  const workflow = resolveWorkflowRequest(settings, request, end);
  const window = workflow.effective.window,
    discovery_policy = validateDiscovery(settings);
  requireValue(
    window === null
      ? start === undefined || start === null
      : (start === undefined || start === window.start) && end === window.end,
    "input_window_conflicts_with_request",
  );
  requireValue(
    library.complete === true && Array.isArray(library.papers) && typeof library.observationTime === "string",
    "complete_dated_library_required",
  );
  requireValue(
    (window === null || (validDate(window.start) && validDate(window.end) && window.start <= window.end)) &&
      /^[a-zA-Z0-9_-]+$/.test(runId),
    "invalid_run_window",
  );
  requireValue(
    profile.schema_version === 1 && Array.isArray(profile.feedback) && Array.isArray(profile.themes),
    "invalid_profile",
  );
  const topicVocabulary = vocabularyFor(settings, library);
  const groups = mergeCandidates(batches);
  const candidates = groups.map((g, groupIndex) => {
    const titles = [...new Set(g.observations.map((o) => titleKey(o.title)).filter(Boolean))];
    const matchedEvents = events.filter((e) => overlaps(eventKeys(e), g.keys) || titles.includes(titleKey(e.title)));
    const exactEvents = matchedEvents.filter((e) => sameVersion(eventKeys(e), g.keys));
    const current = library.papers.filter((p) => sameVersion(keys(paperRow(p)), g.keys));
    // Matching titles suggest a version/identity review, never proof of a saved
    // duplicate. This also holds when either side lacks a known identifier.
    const related = library.papers.filter(
      (p) =>
        ((titles.includes(titleKey(paperRow(p).title)) || overlaps(keys(paperRow(p)), g.keys)) &&
          !sameVersion(keys(paperRow(p)), g.keys)) ||
        g.observations.some((o) =>
          [o.related_doi, o.published_doi].some((d) => doi(d) && keys(paperRow(p)).includes("doi:" + doi(d))),
        ),
    );
    const saved = exactEvents.filter((e) => e.status === "saved");
    // Title-only uncertainty must still block dispatch. Only a saved resolution
    // bound to that uncertain event's own identity can clear the block.
    const uncertain = matchedEvents.filter(
      (e) =>
        ["outcome_unknown", "pending"].includes(e.status) &&
        !events.some(
          (s) => s.status === "saved" && s.resolves.includes(e.event_id) && overlaps(eventKeys(s), eventKeys(e)),
        ),
    );
    const dismissed = exactEvents.some((e) => e.status === "dismissed");
    const text = g.observations
      .map((o) => [o.title, o.abstract].filter((x) => typeof x === "string").join(" "))
      .join(" ")
      .toLowerCase();
    const signals =
      workflow?.effective.reuse_preferences === false
        ? []
        : profile.themes
            .map((t) => ({
              id: t.id,
              basis: t.basis,
              matched_terms: t.terms.filter((term) => text.includes(term.toLowerCase())),
            }))
            .filter((t) => t.matched_terms.length);
    const feedback = profile.feedback
      .filter((f) => overlaps(keys(f), g.keys))
      .map((f) => ({ doi: f.doi, verdict: f.verdict }));
    let status = "needs_semantic_review";
    if (!g.keys.length) status = "needs_identifier";
    // A shared preprint ID can connect distinct versions. Keep their evidence
    // together for review, but never let one selection stand for both DOIs.
    if (related.length || matchedEvents.length !== exactEvents.length || doiKeys(g.keys).length > 1)
      status = "related_version_review";
    if (current.length) status = "already_in_library";
    if (saved.length) status = "previously_saved";
    if (dismissed) status = "previously_dismissed";
    if (uncertain.length) status = "reconcile_before_write";
    const candidateRelated = groups.filter(
      (other) => other !== g && other.observations.some((o) => titles.includes(titleKey(o.title))),
    );
    if (status === "needs_semantic_review" && candidateRelated.length) status = "related_candidate_review";
    const activeSaved = saved.filter((e) => !saved.some((s) => s.resolves.includes(e.event_id)));
    // Equal titles without identifiers are separate unresolved observations, not
    // proven paper identities. Their run-local ordinal keeps IDs distinct and
    // deterministic without merging them or changing identified-paper IDs.
    const candidateIdentity = g.keys.length ? [g.keys, titles] : [g.keys, titles, "unresolved-observation", groupIndex];
    return {
      candidate_id: hash(JSON.stringify(candidateIdentity)).slice(0, 24),
      ...g,
      titles,
      status,
      library_record_ids: current.map((p) => p.id),
      related_record_ids: related.map((p) => p.id),
      related_candidate_keys: candidateRelated.map((other) => other.keys),
      history_event_ids: matchedEvents.map((e) => e.event_id),
      pending_file_tasks: activeSaved.flatMap((e) => e.pending_files.map((f) => ({ record_id: e.record_id, ...f }))),
      interest_signals: signals,
      explicit_feedback: feedback,
      review: null,
    };
  });
  // Signals explain possible interest; no numeric relevance threshold or import quota.
  return {
    schema_version: 1,
    run_id: runId,
    window,
    discovery_policy,
    ...(workflow === null ? {} : { workflow, topic_vocabulary: topicVocabulary }),
    library_observation_time: library.observationTime,
    profile,
    source_runs: batches.flatMap((b) => b.source_runs),
    candidates,
    network_writes: false,
    limitations: [
      "Input library freshness is caller-attested; MCP must recheck before writes.",
      "Term matches are screening hints, not relevance decisions.",
      "Dates, access and related versions require documented review.",
      "Unknown and pending writes require exact reconciliation, never reimport.",
    ],
  };
}
export function plan(reviewed, settings) {
  if (reviewed.workflow) {
    const fresh = resolveWorkflowRequest(settings, reviewed.workflow.request, reviewed.workflow.run_end);
    requireValue(JSON.stringify(fresh) === JSON.stringify(reviewed.workflow), "changed_workflow_policy_reprepare");
    requireValue(
      JSON.stringify(reviewed.window) === JSON.stringify(fresh.effective.window),
      "changed_request_window_reprepare",
    );
    requireValue(
      hash(JSON.stringify(loadTopicVocabulary(settings.topic_vocabulary_path, skillRoot))) ===
        reviewed.topic_vocabulary?.sha256,
      "changed_topic_vocabulary_reprepare",
    );
    requireValue(fresh.effective.kind !== "maintenance", "use_library_enrichment_planner");
    requireValue(fresh.effective.destination.intake_tag === "reading-list", "intake_receipt_requires_reading_list");
  } else assertDiscoveryWindow(settings, reviewed.window.start, reviewed.window.end);
  requireValue(
    JSON.stringify(reviewed.discovery_policy) === JSON.stringify(validateDiscovery(settings)),
    "changed_discovery_policy_reprepare",
  );
  requireValue(
    settings.intake?.import_relevant_open_access_on_requested_run === true &&
      settings.intake.attach_available_open_access_documents === true &&
      settings.intake.non_open_access_mode === "bibliographic_only_no_purchase" &&
      settings.acquisition?.allow_paid_acquisition === false &&
      settings.acquisition.require_purchase_confirmation === true,
    "unsupported_or_missing_policy",
  );
  const candidateIds = reviewed.candidates.map((c) => c.candidate_id);
  requireValue(new Set(candidateIds).size === candidateIds.length, "duplicate_candidate_id_reprepare");
  const target = reviewed.workflow?.effective.desired_count;
  requireValue(
    target === undefined ||
      target === null ||
      reviewed.candidates.filter((c) => c.status === "needs_semantic_review" && c.review?.decision === "select")
        .length <= target,
    "selection_exceeds_requested_count_review_needed",
  );
  return reviewed.candidates.map((c) => {
    if (c.status !== "needs_semantic_review") return { candidate_id: c.candidate_id, action: "hold", reason: c.status };
    const r = c.review;
    if (!r || r.decision !== "select")
      return {
        candidate_id: c.candidate_id,
        action: "hold",
        reason: r?.decision === "skip" ? "reviewed_skip" : "review_needed",
      };
    requireValue(
      typeof r.reason === "string" &&
        r.reason.trim() &&
        r.identity_verified === true &&
        r.related_versions_checked === true,
      "review_evidence_required",
    );
    if (reviewed.window !== null) {
      requireValue(
        validDate(r.first_publication_date) && typeof r.date_source === "string" && /^https:\/\//.test(r.date_source),
        "date_evidence_required",
      );
      requireValue(
        r.first_publication_date >= reviewed.window.start && r.first_publication_date <= reviewed.window.end,
        "outside_window",
      );
    }
    requireValue(["open_access", "not_open_access", "unknown"].includes(r.access), "access_evidence_required");
    requireValue(
      r.access !== "open_access" || (typeof r.access_source === "string" && /^https:\/\//.test(r.access_source)),
      "oa_source_required",
    );
    const dois = doiKeys(c.keys);
    requireValue(dois.length === 1, "verified_doi_required_for_import");
    if (reviewed.storage_binding?.backend === "files")
      return { candidate_id: c.candidate_id, action: "hold", reason: "save_chain_requires_pocketbase" };
    const destinationList = reviewed.workflow?.effective.destination.list_id;
    const afterIntakeSave =
      typeof destinationList === "string"
        ? [
            {
              operation: "add-list-items",
              list_id: destinationList,
              scope: "exact_saved_record",
              requires:
                "Fresh live ordinary-list identity, guarded organization preview/confirmation, then exact record list_ids readback.",
              preserve: ["tags", "read_state", "other_list_memberships"],
              verification: "Separate organization receipt; intake saved checkpoint does not verify list membership.",
              unknown_outcome: "Reconcile exact organization receipt; never blind retry.",
            },
          ]
        : [];
    return {
      candidate_id: c.candidate_id,
      doi: dois[0].slice(4),
      keys: c.keys,
      action:
        reviewed.workflow?.effective.processing.main_pdf === false
          ? "guarded_bibliographic_save_pdf_not_requested"
          : r.access === "open_access"
            ? "guarded_save_with_documents"
            : "guarded_bibliographic_save_pdf_pending",
      intake_tag: "reading-list",
      ...(reviewed.workflow
        ? {
            destination: reviewed.workflow.effective.destination,
            processing: reviewed.workflow.effective.processing,
            metadata: reviewed.workflow.effective.metadata,
            after_intake_save: afterIntakeSave,
          }
        : {}),
      reason: r.reason,
      before_dispatch:
        "Preview the selected DOI with fresh duplicate checks. Persist an outcome_unknown checkpoint for this plan and candidate using that exact preview. Confirm only after a newly verified checkpoint. Add reading-list through a guarded additive tag change.",
      after_dispatch:
        "Keep the receipt and exact readback. Use add_intake_tag and any needed attach_document or resume_attachment checkpoints, then complete_save with pending_files. Never retry automatically.",
      purchase_allowed: false,
    };
  });
}
export function planSummary(reviewed, actions) {
  const requested = reviewed.workflow ? reviewed.workflow.effective.desired_count : null,
    selected = actions.filter((a) => a.action !== "hold").length;
  return {
    requested_count: requested,
    selected_count: selected,
    selection_shortfall: requested === null ? null : Math.max(0, requested - selected),
    selection_target_met: requested === null ? null : selected === requested,
    saved_count: null,
    quality_gate_relaxed: false,
  };
}
export function validateEvent(e, evidence) {
  requireValue(
    [1, 2].includes(e.schema_version) &&
      /^[a-zA-Z0-9_-]+$/.test(e.event_id) &&
      typeof e.run_id === "string" &&
      typeof e.title === "string" &&
      e.title.trim() &&
      Array.isArray(e.keys) &&
      e.keys.length &&
      Array.isArray(e.resolves) &&
      Array.isArray(e.pending_files),
    "invalid_event",
  );
  requireValue(
    ["saved", "pending", "outcome_unknown", "dismissed", "deferred"].includes(e.status),
    "invalid_event_status",
  );
  requireValue(e.keys.every((k) => typeof k === "string") && eventKeys(e).length > 0, "invalid_event_identity");
  continuation.validateEvidence(e, evidence);
  requireValue(e.status === "saved" || e.resolves.length === 0, "only_verified_save_can_resolve");
  if (e.status === "saved") {
    const p = e.schema_version === 2 ? evidence.paper : evidence;
    requireValue(
      p &&
        p.deleted === false &&
        p.id === e.record_id &&
        p.collection_id === e.library_id &&
        overlaps(keys(paperRow(p)), eventKeys(e)),
      "saved_readback_mismatch",
    );
    if (Object.hasOwn(e, "intake_tag")) {
      requireValue(
        e.intake_tag === "reading-list" &&
          !Object.hasOwn(e, "intake_list_id") &&
          Array.isArray(p.user_data?.tags) &&
          p.user_data.tags.includes(e.intake_tag),
        "saved_readback_tag_mismatch",
      );
    } else {
      // Preserve immutable historical folder-based receipts, never reinterpret them.
      requireValue(
        typeof e.intake_list_id === "string" &&
          e.intake_list_id.length > 0 &&
          Array.isArray(p.list_ids) &&
          p.list_ids.includes(e.intake_list_id),
        "saved_readback_mismatch",
      );
    }
    requireValue(Array.isArray(p.files), "missing_file_inventory");
    // Saved means verified bibliographic intake, not that every desired file exists.
  }
  if (e.status === "dismissed")
    requireValue(typeof e.user_evidence === "string" && e.user_evidence.trim(), "explicit_dismissal_required");
  return e;
}
export function writeNew(file, value) {
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function verifiedResolutions(event, events, proofOf) {
  if (!event.resolves.length) return event.resolves;
  const proof = proofOf(event);
  const verified = keys(paperRow(event.schema_version === 2 ? proof.paper : proof));
  const saved = eventKeys(event);
  return event.resolves.filter((id) => {
    const prior = events.get(id);
    return (
      prior &&
      prior !== event &&
      continuation.sameTarget(prior, proofOf(prior), event) &&
      continuation.resolvesPaper(eventKeys(prior), saved, verified)
    );
  });
}
// Screening uses only proven links. Never rewrite a stored event or its digest.
function screeningHistory(entries, proofOf) {
  const events = new Map(entries.map((e) => [e.event_id, e]));
  return entries.map((event) => ({ ...event, resolves: verifiedResolutions(event, events, proofOf) }));
}
function fileProof(event) {
  requireValue(
    typeof event.evidence_path === "string" && typeof event.evidence_sha256 === "string",
    "missing_evidence_binding",
  );
  const bytes = fs.readFileSync(event.evidence_path);
  requireValue(hash(bytes) === event.evidence_sha256, "changed_checkpoint_evidence");
  return JSON.parse(bytes);
}
export function loadEvents(directory) {
  const entries = fs
    .readdirSync(directory)
    .filter((n) => n.endsWith(".json"))
    .sort()
    .map((n) => read(path.join(directory, n)));
  const seen = new Set();
  for (const e of entries) {
    requireValue(!seen.has(e.event_id), "duplicate_event_id");
    seen.add(e.event_id);
    const proof = fileProof(e);
    validateEvent(e, proof);
  }
  return screeningHistory(entries, fileProof);
}
export function checkpoint(event, evidencePath, directory) {
  // File history can reconcile earlier writes but cannot claim the next
  // tag/attachment step, so it must never authorize the initial import.
  requireValue(
    event.schema_version !== 2 && !["outcome_unknown", "pending"].includes(event.status),
    "save_chain_requires_pocketbase",
  );
  const lock = path.join(directory, ".intake-writer");
  fs.mkdirSync(lock, { mode: 0o700 });
  try {
    const bytes = fs.readFileSync(evidencePath),
      existing = loadEvents(directory);
    const proof = JSON.parse(bytes);
    validateEvent(event, proof);
    continuation.validateNewEvent(event, proof);
    const prior = new Map(existing.map((e) => [e.event_id, e]));
    requireValue(!prior.has(event.event_id), "duplicate_event_id");
    requireValue(
      verifiedResolutions(event, prior, (e) => (e === event ? proof : fileProof(e))).length === event.resolves.length,
      "invalid_resolution_target",
    );
    const result = { ...event, evidence_path: path.resolve(evidencePath), evidence_sha256: hash(bytes) };
    writeNew(path.join(directory, event.event_id + ".json"), result);
    return result;
  } finally {
    fs.rmdirSync(lock);
  }
}
export async function prepareStored(input, settings, store) {
  const { validateStorage, snapshotBinding } = await import("./pocketbase-store.mjs");
  const config = validateStorage(settings);
  const snapshot = config.backend === "pocketbase" ? await store.snapshot() : null;
  const proofs = snapshot && new Map(snapshot.evidence.map((row) => [row.sha256, row.content]));
  const events = snapshot
    ? screeningHistory(
        snapshot.intake_events.map((r) => JSON.parse(r.content)),
        (e) => JSON.parse(proofs.get(e.evidence_sha256)),
      )
    : loadEvents(input.history);
  const bindings = [];
  function bound(file) {
    const bytes = fs.readFileSync(file);
    bindings.push({ path: path.resolve(file), sha256: hash(bytes) });
    return JSON.parse(bytes);
  }
  const library = bound(input.library);
  const profile = snapshot ? JSON.parse(snapshot.profile.content) : bound(input.profile);
  const result = prepare({
    library,
    batches: input.batches.map(bound),
    profile,
    events,
    start: input.start,
    end: input.end,
    runId: input.run_id,
    settings,
    ...(Object.hasOwn(input, "request") ? { request: input.request } : {}),
  });
  result.input_bindings = bindings;
  if (snapshot) result.storage_binding = snapshotBinding(snapshot);
  else {
    result.storage_binding = { backend: "files" };
    result.history_binding = { path: path.resolve(input.history), sha256: hash(JSON.stringify(events)) };
  }
  return result;
}
export async function validateStoredInputs(input, settings, store, request, selectedId) {
  const { validateStorage } = await import("./pocketbase-store.mjs");
  const config = validateStorage(settings);
  requireValue(input.storage_binding?.backend === config.backend, "prepared_storage_backend_mismatch");
  const files = config.backend === "files";
  requireValue(
    Array.isArray(input.input_bindings) && input.input_bindings.length >= (files ? 3 : 2),
    "missing_input_bindings",
  );
  const [library, ...sources] = input.input_bindings.map((b) => b.path);
  const fresh = await prepareStored(
    request === undefined
      ? {
          library,
          ...(files ? { profile: sources.shift(), history: input.history_binding.path } : {}),
          batches: sources,
          run_id: input.run_id,
          end: input.workflow.run_end,
          request: input.workflow.request,
        }
      : request,
    settings,
    store,
  );
  if (
    selectedId !== undefined &&
    fresh.storage_binding.expected_history_version > input.storage_binding.expected_history_version
  ) {
    // Earlier papers in this plan can have completed. Recheck the selected paper
    // against current history. Only unrelated candidates may have changed.
    requireValue(
      fresh.storage_binding.expected_profile_version === input.storage_binding.expected_profile_version,
      "changed_storage_reprepare",
    );
    requireValue(
      isDeepStrictEqual(
        fresh.candidates.map((c) => c.candidate_id),
        input.candidates.map((c) => c.candidate_id),
      ),
      "changed_preparation_reprepare",
    );
    fresh.storage_binding = input.storage_binding;
    fresh.candidates = fresh.candidates.map((candidate, i) =>
      candidate.candidate_id === selectedId ? candidate : { ...input.candidates[i], review: null },
    );
  }
  requireValue(isDeepStrictEqual(input.storage_binding, fresh.storage_binding), "changed_storage_reprepare");
  requireValue(isDeepStrictEqual(input.input_bindings, fresh.input_bindings), "changed_prepared_input");
  requireValue(isDeepStrictEqual(input.history_binding, fresh.history_binding), "changed_history_reprepare");
  // Compare as serialized JSON so omitted optional fields survive a CLI round trip.
  const original = { ...input, candidates: input.candidates.map((c) => ({ ...c, review: null })) };
  requireValue(
    isDeepStrictEqual(JSON.parse(JSON.stringify(original)), JSON.parse(JSON.stringify(fresh))),
    "changed_preparation_reprepare",
  );
}
export async function reviewedPlan(file, settings, store, selectedId) {
  const bytes = fs.readFileSync(file);
  const { request_binding, ...reviewed } = JSON.parse(bytes);
  requireValue(
    typeof request_binding?.path === "string" && typeof request_binding.sha256 === "string",
    "missing_request_binding_reprepare",
  );
  const request = fs.readFileSync(request_binding.path);
  requireValue(hash(request) === request_binding.sha256, "changed_request_reprepare");
  await validateStoredInputs(reviewed, settings, store, JSON.parse(request), selectedId);
  const actions = plan(reviewed, settings);
  return {
    reviewed_path: path.resolve(file),
    reviewed_sha256: hash(bytes),
    run_id: reviewed.run_id,
    window: reviewed.window,
    discovery_policy: reviewed.discovery_policy,
    workflow: reviewed.workflow,
    actions,
    summary: planSummary(reviewed, actions),
    storage_binding: reviewed.storage_binding,
    network_writes: false,
  };
}

export async function checkpointStored(input, directory, settings, store) {
  const { validateStorage, evidenceRow, eventRow, snapshotBinding } = await import("./pocketbase-store.mjs");
  if (validateStorage(settings).backend === "files") {
    requireValue(input.storage_binding?.backend === "files", "checkpoint_storage_binding_required");
    return { event: checkpoint(input.event, input.evidence_path, directory), storage_binding: { backend: "files" } };
  }
  requireValue(input.storage_binding?.backend === "pocketbase", "checkpoint_storage_binding_required");
  let evidence = evidenceRow(input.evidence_path);
  validateEvent(input.event, JSON.parse(evidence.content));
  // Identical pending readbacks can recur in separate checkpoints. Evidence is
  // content-addressed: retain its first canonical path rather than relocating it.
  const snapshot = await store.snapshot(),
    existing = snapshot.evidence.find((row) => row.sha256 === evidence.sha256);
  if (["outcome_unknown", "pending"].includes(input.event.status)) {
    requireValue(
      !snapshot.intake_events.some((row) => row.event_id === input.event.event_id),
      "existing_checkpoint_requires_external_reconciliation",
    );
  }
  requireValue(isDeepStrictEqual(input.storage_binding, snapshotBinding(snapshot)), "stale_storage_reprepare");
  if (input.event.schema_version === 1 && input.event.status === "outcome_unknown") {
    continuation.validateNewEvent(input.event, JSON.parse(evidence.content));
    const approved = read(input.plan_path);
    const current = await reviewedPlan(
      approved.reviewed_path,
      settings,
      { snapshot: async () => snapshot },
      input.candidate_id,
    );
    const selected = current.actions.find((a) => a.candidate_id === input.candidate_id);
    requireValue(
      isDeepStrictEqual(current, approved) &&
        current.run_id === input.event.run_id &&
        selected &&
        selected.action !== "hold" &&
        input.event.keys.includes("doi:" + selected.doi) &&
        input.event.keys.every((k) => selected.keys.includes(k)),
      "import_selection_mismatch",
    );
  }
  if (existing) {
    requireValue(
      existing.content === evidence.content && existing.byte_length === evidence.byte_length,
      "evidence_content_conflict",
    );
    evidence = existing;
  }
  const event = { ...input.event, evidence_path: evidence.path, evidence_sha256: evidence.sha256 };
  const bundle = {
    schema_version: 1,
    evidence: [evidence],
    intake_events: [eventRow(event, directory, "intake")],
    download_events: [],
    expected_history_version: input.storage_binding.expected_history_version,
    expected_profile_version: input.storage_binding.expected_profile_version,
  };
  const after = await store.append(bundle);
  requireValue(
    !(["outcome_unknown", "pending"].includes(event.status) && after.append_outcome === "already_present"),
    "existing_checkpoint_requires_external_reconciliation",
  );
  return { event, storage_binding: snapshotBinding(after) };
}
async function main() {
  const [command, inputPath, output] = process.argv.slice(2);
  requireValue(command && inputPath && output && process.argv.length === 5, "usage_command_request_output");
  const bytes = fs.readFileSync(inputPath);
  const input = JSON.parse(bytes);
  const settings = readDiscoverySettings();
  const { validateStorage, liveStore } = await import("./pocketbase-store.mjs");
  const config = validateStorage(settings),
    store = config.backend === "pocketbase" ? await liveStore(settings) : null;
  if (command === "prepare") {
    const result = await prepareStored(input, settings, store);
    result.request_binding = { path: path.resolve(inputPath), sha256: hash(bytes) };
    writeNew(output, result);
    console.log(
      JSON.stringify({
        candidates: result.candidates.length,
        status_counts: result.candidates.reduce((a, c) => ((a[c.status] = (a[c.status] ?? 0) + 1), a), {}),
      }),
    );
  } else if (command === "plan") {
    writeNew(output, await reviewedPlan(inputPath, settings, store));
  } else if (command === "checkpoint") {
    const result = await checkpointStored(input, output, settings, store);
    console.log(JSON.stringify({ status: "checkpoint_saved", storage_binding: result.storage_binding }));
  } else throw new Error("unknown_command");
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(() => {
    console.error("intake_workflow_failed; no external mutation is authorized without a verified checkpoint");
    process.exitCode = 1;
  });
}
