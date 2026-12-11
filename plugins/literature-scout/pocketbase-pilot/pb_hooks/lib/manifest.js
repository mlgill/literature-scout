const downloadHistory = require(__hooks + "/lib/download-history.js");
const intakeContinuation = require(__hooks + "/lib/intake-continuation.js");
const normalizedDoi = (value) => {
  if (typeof value !== "string") return null;
  let result = value.trim().replace(/^doi:\s*/i, "");
  if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(result)) {
    try {
      result = decodeURIComponent(result.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, ""));
    } catch (_) {
      return null;
    }
  }
  return /^10\.\d{4,9}\/\S+$/i.test(result) ? result.toLowerCase() : null;
};
const normalizedArxiv = (value) => {
  if (typeof value !== "string") return null;
  const result = value
    .trim()
    .replace(/^https?:\/\/arxiv\.org\/abs\//i, "")
    .replace(/^arxiv:/i, "")
    .replace(/v\d+$/i, "");
  return /^(\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})$/i.test(result) ? result.toLowerCase() : null;
};

const identityKeys = (keys) => {
  const result = new Set();
  for (const key of keys) {
    if (typeof key !== "string") continue;
    if (key.indexOf("doi:") === 0) {
      const doi = normalizedDoi(key.slice(4));
      if (doi) {
        result.add(`doi:${doi}`);
        if (doi.indexOf("10.48550/arxiv.") === 0) {
          const arxiv = normalizedArxiv(doi.slice("10.48550/arxiv.".length));
          if (arxiv) result.add(`arxiv:${arxiv}`);
        }
      }
    } else if (key.indexOf("arxiv:") === 0) {
      const arxiv = normalizedArxiv(key.slice(6));
      if (arxiv) result.add(`arxiv:${arxiv}`);
    }
  }
  return [...result];
};
const canonicalKey = (key) =>
  typeof key === "string" &&
  (key.indexOf("doi:") === 0
    ? normalizedDoi(key.slice(4)) === key.slice(4)
    : key.indexOf("arxiv:") === 0 && normalizedArxiv(key.slice(6)) === key.slice(6));

module.exports = function applyManifest(app, manifest) {
  if (
    manifest.schema_version !== 1 ||
    !manifest.profile ||
    !Array.isArray(manifest.evidence) ||
    !Array.isArray(manifest.intake_events) ||
    !Array.isArray(manifest.download_events)
  ) {
    throw new Error("readcube_pilot_manifest_invalid");
  }

  const required = (value, code) => {
    if (!value) throw new Error(code);
  };
  const rows = (collection, field, value) =>
    app.findRecordsByFilter(collection, `${field} = {:value}`, "", 1, 0, { value });
  const getOrThrow = (collection, field, value) => {
    const found = rows(collection, field, value);
    return found.length ? found[0] : null;
  };
  const digest = (text) => $security.sha256(text);
  const savedEvidenceKeys = (evidence) => {
    const extIds = evidence.ext_ids || {};
    const doi = normalizedDoi(extIds.doi);
    const arxiv =
      normalizedArxiv(extIds.arxiv) ||
      (doi && doi.indexOf("10.48550/arxiv.") === 0 ? normalizedArxiv(doi.slice("10.48550/arxiv.".length)) : null);
    const keys = [];
    if (doi) keys.push(`doi:${doi}`);
    if (arxiv) keys.push(`arxiv:${arxiv}`);
    return keys;
  };
  const storedOrIncoming = (field, allIncoming) => {
    const existing = allIncoming.find((row) => JSON.parse(row.content).event_id === field);
    if (existing) return JSON.parse(existing.content);
    const stored = getOrThrow("intake_events", "event_id", field);
    return stored ? JSON.parse(stored.getString("canonical_json")) : null;
  };

  required(
    typeof manifest.profile.path === "string" &&
      manifest.profile.path.length > 0 &&
      typeof manifest.profile.content === "string",
    "profile_input_missing"
  );
  required(digest(manifest.profile.content) === manifest.profile.sha256, "profile_digest_mismatch");
  const profile = JSON.parse(manifest.profile.content);
  required(
    profile.schema_version === 1 && Array.isArray(profile.feedback) && Array.isArray(profile.themes),
    "profile_schema_invalid"
  );

  const evidenceBySha = new Map();
  for (const item of manifest.evidence) {
    required(typeof item.sha256 === "string" && /^[a-f0-9]{64}$/.test(item.sha256), "evidence_digest_missing");
    required(typeof item.content === "string" && digest(item.content) === item.sha256, "evidence_digest_mismatch");
    required(
      typeof item.byte_length === "number" && item.byte_length === toBytes(item.content).length,
      "evidence_byte_length_mismatch"
    );
    required(typeof item.path === "string" && item.path.length > 0, "evidence_path_missing");
    required(!evidenceBySha.has(item.sha256), "duplicate_evidence_sha256");
    evidenceBySha.set(item.sha256, item);
  }

  const validateEvents = (incoming, collection, kind) => {
    const byId = new Map();
    for (const row of incoming) {
      required(
        typeof row.path === "string" && row.path.length > 0 && typeof row.content === "string",
        `${kind}_payload_missing`
      );
      required(digest(row.content) === row.sha256, `${kind}_payload_digest_mismatch`);
      const value = JSON.parse(row.content);
      required(
        typeof value.event_id === "string" && /^[a-zA-Z0-9_-]+$/.test(value.event_id),
        `${kind}_event_id_invalid`
      );
      required(!byId.has(value.event_id), `${kind}_duplicate_event_id`);
      required(
        typeof value.evidence_sha256 === "string" && evidenceBySha.has(value.evidence_sha256),
        `${kind}_evidence_missing`
      );
      required(value.evidence_path === evidenceBySha.get(value.evidence_sha256).path, `${kind}_evidence_path_mismatch`);
      byId.set(value.event_id, { row, value });
    }

    for (const { row, value } of byId.values()) {
      if (kind === "intake") {
        required([1, 2].includes(value.schema_version), "intake_schema_invalid");
        required(row.status === value.status && row.run_id === value.run_id, "intake_extracted_fields_mismatch");
        required(
          ["saved", "pending", "outcome_unknown", "dismissed", "deferred"].includes(value.status),
          "intake_status_invalid"
        );
        required(
          Array.isArray(value.keys) && value.keys.length > 0 && Array.isArray(value.resolves),
          "intake_identity_invalid"
        );
        required(value.status === "saved" || value.resolves.length === 0, "only_saved_event_can_resolve");
        intakeContinuation.validateEvidence(value, JSON.parse(evidenceBySha.get(value.evidence_sha256).content));
        if (value.status === "dismissed")
          required(
            typeof value.user_evidence === "string" && value.user_evidence.trim().length > 0,
            "explicit_dismissal_required"
          );
        for (const resolvedId of value.resolves) {
          const target = storedOrIncoming(resolvedId, incoming);
          required(
            target &&
              Array.isArray(target.keys) &&
              identityKeys(target.keys).some((key) => identityKeys(value.keys).includes(key)),
            "orphan_or_unrelated_resolution"
          );
        }
        if (value.status === "saved") {
          const storedEvidence = JSON.parse(evidenceBySha.get(value.evidence_sha256).content);
          const evidence = value.schema_version === 2 ? storedEvidence.paper : storedEvidence;
          required(
            evidence.deleted === false &&
              evidence.id === value.record_id &&
              evidence.collection_id === value.library_id,
            "saved_evidence_record_mismatch"
          );
          if (Object.prototype.hasOwnProperty.call(value, "intake_tag")) {
            required(
              value.intake_tag === "reading-list" &&
                !Object.prototype.hasOwnProperty.call(value, "intake_list_id") &&
                evidence.user_data &&
                Array.isArray(evidence.user_data.tags) &&
                evidence.user_data.tags.includes(value.intake_tag),
              "saved_evidence_intake_tag_mismatch"
            );
          } else {
            // Old immutable receipts retain their original folder evidence.
            required(
              typeof value.intake_list_id === "string" &&
                value.intake_list_id.length > 0 &&
                Array.isArray(evidence.list_ids) &&
                evidence.list_ids.includes(value.intake_list_id),
              "saved_evidence_intake_list_mismatch"
            );
          }
          required(Array.isArray(evidence.files), "saved_evidence_file_inventory_missing");
          required(
            savedEvidenceKeys(evidence).some((key) => identityKeys(value.keys).includes(key)),
            "saved_evidence_identity_key_mismatch"
          );
        }
      } else {
        required(
          row.outcome === value.outcome && row.role === value.role && row.method === value.method,
          "download_extracted_fields_mismatch"
        );
        required(["verified", "failed", "blocked"].includes(value.outcome), "download_outcome_invalid");
        required(["primary", "supplement"].includes(value.role), "download_role_invalid");
      }
      required(typeof row.sha256 === "string" && row.sha256.length === 64, `${kind}_payload_digest_missing`);
    }

    for (const { row, value } of byId.values()) {
      const existing = getOrThrow(collection, "event_id", value.event_id);
      if (
        existing &&
        (existing.getString("payload_sha256") !== row.sha256 ||
          existing.getString("canonical_json") !== row.content ||
          existing.getString("evidence_sha256") !== value.evidence_sha256)
      ) {
        throw new Error(`${kind}_immutable_event_conflict`);
      }
    }
    return byId;
  };

  const intakeById = validateEvents(manifest.intake_events, "intake_events", "intake");
  const intakeRows = new Map(
    app.findAllRecords("intake_events").map((record) => [
      record.getString("event_id"),
      {
        event_id: record.getString("event_id"),
        content: record.getString("canonical_json"),
        sha256: record.getString("payload_sha256"),
      },
    ])
  );
  for (const row of manifest.intake_events) intakeRows.set(row.event_id, row);
  const intakeProofs = new Map(
    app.findAllRecords("evidence_blobs").map((record) => [
      record.getString("evidence_sha256"),
      {
        sha256: record.getString("evidence_sha256"),
        content: record.getString("payload_text"),
      },
    ])
  );
  for (const row of manifest.evidence) intakeProofs.set(row.sha256, row);
  intakeContinuation.validateRows([...intakeRows.values()], [...intakeProofs.values()], digest);
  const downloadById = validateEvents(manifest.download_events, "download_events", "download");
  const downloadRows = new Map(
    app.findAllRecords("download_events").map((record) => {
      const row = {
        event_id: record.getString("event_id"),
        content: record.getString("canonical_json"),
        sha256: record.getString("payload_sha256"),
        outcome: record.getString("outcome"),
        role: record.getString("role"),
        method: record.getString("method"),
      };
      return [row.event_id, row];
    })
  );
  for (const row of manifest.download_events) downloadRows.set(row.event_id, row);
  // Manifest import is a preservation path: historical timestamps stay readable.
  // Only the live append route rejects future/new timestamps.
  downloadHistory.validateRows([...downloadRows.values()], digest, [], null);

  const profileRecord = getOrThrow("profile_snapshots", "profile_sha256", manifest.profile.sha256);
  if (profileRecord && profileRecord.getString("canonical_json") !== manifest.profile.content) {
    throw new Error("profile_immutable_snapshot_conflict");
  }

  for (const item of evidenceBySha.values()) {
    const existing = getOrThrow("evidence_blobs", "evidence_sha256", item.sha256);
    if (
      existing &&
      (existing.getString("payload_text") !== item.content || existing.getString("source_path") !== item.path)
    ) {
      throw new Error("evidence_immutable_blob_conflict");
    }
  }

  const validateProfileRows = (collection, values, profileSha) => {
    for (let ordinal = 0; ordinal < values.length; ordinal += 1) {
      const canonical = JSON.stringify(values[ordinal]);
      const existing = app.findRecordsByFilter(
        collection,
        "profile_sha256 = {:profileSha} && ordinal = {:ordinal}",
        "",
        1,
        0,
        { profileSha, ordinal: ordinal + 1 }
      );
      if (existing.length && existing[0].getString("canonical_json") !== canonical) {
        throw new Error("profile_component_immutable_conflict");
      }
    }
  };
  validateProfileRows("profile_feedback", profile.feedback, manifest.profile.sha256);
  validateProfileRows("inferred_themes", profile.themes, manifest.profile.sha256);

  const saveIfMissing = (collection, field, key, values) => {
    if (getOrThrow(collection, field, key)) return;
    const record = new Record(app.findCollectionByNameOrId(collection));
    record.load(values);
    app.save(record);
  };

  saveIfMissing("profile_snapshots", "profile_sha256", manifest.profile.sha256, {
    profile_sha256: manifest.profile.sha256,
    canonical_json: manifest.profile.content,
    source_path: manifest.profile.path,
  });

  for (const item of evidenceBySha.values()) {
    saveIfMissing("evidence_blobs", "evidence_sha256", item.sha256, {
      evidence_sha256: item.sha256,
      byte_length: item.byte_length,
      payload_text: item.content,
      source_path: item.path,
    });
  }

  for (let ordinal = 0; ordinal < profile.feedback.length; ordinal += 1) {
    const canonical = JSON.stringify(profile.feedback[ordinal]);
    const existing = app.findRecordsByFilter(
      "profile_feedback",
      "profile_sha256 = {:profileSha} && ordinal = {:ordinal}",
      "",
      1,
      0,
      { profileSha: manifest.profile.sha256, ordinal: ordinal + 1 }
    );
    if (!existing.length) {
      const record = new Record(app.findCollectionByNameOrId("profile_feedback"));
      record.load({ profile_sha256: manifest.profile.sha256, ordinal: ordinal + 1, canonical_json: canonical });
      app.save(record);
    }
  }

  for (let ordinal = 0; ordinal < profile.themes.length; ordinal += 1) {
    const canonical = JSON.stringify(profile.themes[ordinal]);
    const existing = app.findRecordsByFilter(
      "inferred_themes",
      "profile_sha256 = {:profileSha} && ordinal = {:ordinal}",
      "",
      1,
      0,
      { profileSha: manifest.profile.sha256, ordinal: ordinal + 1 }
    );
    if (!existing.length) {
      const record = new Record(app.findCollectionByNameOrId("inferred_themes"));
      record.load({ profile_sha256: manifest.profile.sha256, ordinal: ordinal + 1, canonical_json: canonical });
      app.save(record);
    }
  }

  const saveEvents = (collection, incoming, byId, kind) => {
    for (const { row, value } of byId.values()) {
      if (getOrThrow(collection, "event_id", value.event_id)) continue;
      const projected = {
        event_id: value.event_id,
        payload_sha256: row.sha256,
        evidence_sha256: value.evidence_sha256,
        canonical_json: row.content,
        source_path: row.path,
      };
      if (kind === "intake") {
        projected.status = value.status;
        projected.run_id = value.run_id;
      } else {
        projected.outcome = value.outcome;
        projected.role = value.role;
        projected.method = value.method;
      }
      const record = new Record(app.findCollectionByNameOrId(collection));
      record.load(projected);
      app.save(record);
    }
  };

  saveEvents("intake_events", manifest.intake_events, intakeById, "intake");
  saveEvents("download_events", manifest.download_events, downloadById, "download");
};
module.exports.identityKeys = identityKeys;
module.exports.canonicalKey = canonicalKey;
module.exports.validateDownloads = downloadHistory.validateRows;
