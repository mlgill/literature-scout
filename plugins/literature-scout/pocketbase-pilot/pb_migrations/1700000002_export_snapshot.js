migrate((app) => {
  const outputDir = $os.getenv("READCUBE_PILOT_EXPORT_DIR");
  if (!outputDir) {
    throw new Error("readcube_pilot_export_dir_required");
  }

  const requireValue = (value, code) => {
    if (!value) throw new Error(code);
  };
  const digest = (text) => $security.sha256(text);
  const identityKeys = require(__hooks + "/lib/manifest.js").identityKeys;
  const findAll = (collection) => app.findAllRecords(collection);
  const writeNew = (path, content) => $os.writeFile(path, content, 0o600);
  const collectionNames = [
    "profile_snapshots",
    "profile_feedback",
    "inferred_themes",
    "evidence_blobs",
    "intake_events",
    "download_events",
  ];
  for (const name of collectionNames) {
    const collection = app.findCollectionByNameOrId(name);
    requireValue(
      collection.listRule === null &&
        collection.viewRule === null &&
        collection.createRule === null &&
        collection.updateRule === null &&
        collection.deleteRule === null,
      "collection_api_rules_not_locked"
    );
  }

  const profiles = findAll("profile_snapshots");
  const hasHeads = app.findAllCollections().some((collection) => collection.name === "workflow_heads");
  const heads = hasHeads ? findAll("workflow_heads") : [];
  requireValue(hasHeads ? heads.length === 1 : profiles.length === 1, "pilot_export_requires_unambiguous_profile_head");
  const profileRecord = hasHeads
    ? profiles.find((row) => row.getString("profile_sha256") === heads[0].getString("profile_sha256"))
    : profiles[0];
  requireValue(profileRecord, "pilot_export_profile_head_missing");
  const profileJson = profileRecord.getString("canonical_json");
  const profile = JSON.parse(profileJson);
  requireValue(digest(profileJson) === profileRecord.getString("profile_sha256"), "profile_snapshot_digest_mismatch");

  const feedbackRows = findAll("profile_feedback")
    .filter((row) => row.getString("profile_sha256") === profileRecord.getString("profile_sha256"))
    .sort((a, b) => a.getInt("ordinal") - b.getInt("ordinal"));
  const themeRows = findAll("inferred_themes")
    .filter((row) => row.getString("profile_sha256") === profileRecord.getString("profile_sha256"))
    .sort((a, b) => a.getInt("ordinal") - b.getInt("ordinal"));
  requireValue(
    feedbackRows.length === profile.feedback.length && themeRows.length === profile.themes.length,
    "profile_component_count_mismatch"
  );
  for (let i = 0; i < feedbackRows.length; i += 1)
    requireValue(
      JSON.stringify(JSON.parse(feedbackRows[i].getString("canonical_json"))) === JSON.stringify(profile.feedback[i]),
      "explicit_feedback_mismatch"
    );
  for (let i = 0; i < themeRows.length; i += 1)
    requireValue(
      JSON.stringify(JSON.parse(themeRows[i].getString("canonical_json"))) === JSON.stringify(profile.themes[i]),
      "inferred_theme_mismatch"
    );

  const evidenceRows = findAll("evidence_blobs");
  const evidenceBySha = new Map();
  for (const row of evidenceRows) {
    const sha = row.getString("evidence_sha256");
    const content = row.getString("payload_text");
    requireValue(
      digest(content) === sha && toBytes(content).length === row.getInt("byte_length"),
      "evidence_payload_digest_mismatch"
    );
    evidenceBySha.set(sha, content);
  }

  const intakeRows = findAll("intake_events");
  const intakeById = new Map();
  const uncertainIds = new Set();
  const resolvedIds = new Set();
  const statusCounts = {};
  for (const row of intakeRows) {
    const content = row.getString("canonical_json");
    const event = JSON.parse(content);
    requireValue(digest(content) === row.getString("payload_sha256"), "intake_payload_digest_mismatch");
    requireValue(
      event.event_id === row.getString("event_id") &&
        event.status === row.getString("status") &&
        event.run_id === row.getString("run_id"),
      "intake_extracted_fields_mismatch"
    );
    requireValue(
      evidenceBySha.has(row.getString("evidence_sha256")) && event.evidence_sha256 === row.getString("evidence_sha256"),
      "intake_evidence_reference_missing"
    );
    requireValue(!intakeById.has(event.event_id), "duplicate_intake_event_id");
    intakeById.set(event.event_id, event);
    statusCounts[event.status] = (statusCounts[event.status] || 0) + 1;
    if (event.status === "pending" || event.status === "outcome_unknown") uncertainIds.add(event.event_id);
    if (event.status === "saved") for (const id of event.resolves) resolvedIds.add(id);
    if (event.status === "saved") {
      const savedEvidence = JSON.parse(evidenceBySha.get(row.getString("evidence_sha256")));
      const extIds = savedEvidence.ext_ids || {};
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
      const normalizeArxiv = (value) => {
        if (typeof value !== "string") return null;
        const result = value
          .trim()
          .replace(/^https?:\/\/arxiv\.org\/abs\//i, "")
          .replace(/^arxiv:/i, "")
          .replace(/v\d+$/i, "");
        return /^(\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})$/i.test(result) ? result.toLowerCase() : null;
      };
      const doi = normalizedDoi(extIds.doi);
      const arxiv =
        normalizeArxiv(extIds.arxiv) ||
        (doi && doi.indexOf("10.48550/arxiv.") === 0 ? normalizeArxiv(doi.slice("10.48550/arxiv.".length)) : null);
      const evidenceKeys = [];
      if (doi) evidenceKeys.push(`doi:${doi}`);
      if (arxiv) evidenceKeys.push(`arxiv:${arxiv}`);
      requireValue(
        evidenceKeys.some((key) => identityKeys(event.keys).includes(key)),
        "saved_evidence_identity_key_mismatch"
      );
    }
  }
  for (const event of intakeById.values()) {
    for (const id of event.resolves) {
      const target = intakeById.get(id);
      requireValue(
        event.status === "saved" &&
          target &&
          identityKeys(target.keys).some((key) => identityKeys(event.keys).includes(key)),
        "intake_resolution_edge_invalid"
      );
    }
  }

  const downloadRows = findAll("download_events");
  const downloadById = new Map();
  for (const row of downloadRows) {
    const content = row.getString("canonical_json");
    const event = JSON.parse(content);
    requireValue(digest(content) === row.getString("payload_sha256"), "download_payload_digest_mismatch");
    requireValue(
      event.event_id === row.getString("event_id") &&
        event.outcome === row.getString("outcome") &&
        event.role === row.getString("role") &&
        event.method === row.getString("method"),
      "download_extracted_fields_mismatch"
    );
    requireValue(
      evidenceBySha.has(row.getString("evidence_sha256")) && event.evidence_sha256 === row.getString("evidence_sha256"),
      "download_evidence_reference_missing"
    );
    requireValue(!downloadById.has(event.event_id), "duplicate_download_event_id");
    downloadById.set(event.event_id, event);
  }

  const files = [];
  const exportPath = (kind, name) => `${outputDir}/${kind}/${name}`;
  $os.mkdir(outputDir, 0o700);
  $os.mkdir(`${outputDir}/profile_feedback`, 0o700);
  $os.mkdir(`${outputDir}/inferred_themes`, 0o700);
  $os.mkdir(`${outputDir}/evidence`, 0o700);
  $os.mkdir(`${outputDir}/intake_events`, 0o700);
  $os.mkdir(`${outputDir}/download_events`, 0o700);
  // Retain every immutable revision, while profile.json remains the active head.
  $os.mkdir(`${outputDir}/profile_snapshots`, 0o700);
  for (const row of profiles) {
    const content = row.getString("canonical_json");
    const sha = row.getString("profile_sha256");
    requireValue(digest(content) === sha, "historical_profile_digest_mismatch");
    const value = JSON.parse(content);
    for (const [collection, values] of [
      ["profile_feedback", value.feedback],
      ["inferred_themes", value.themes],
    ]) {
      const components = findAll(collection)
        .filter((item) => item.getString("profile_sha256") === sha)
        .sort((a, b) => a.getInt("ordinal") - b.getInt("ordinal"));
      requireValue(components.length === values.length, "historical_profile_component_count_mismatch");
      for (let i = 0; i < components.length; i++)
        requireValue(
          components[i].getInt("ordinal") === i + 1 &&
            components[i].getString("canonical_json") === JSON.stringify(values[i]),
          "historical_profile_component_mismatch"
        );
    }
    const relativePath = `profile_snapshots/${sha}.json`;
    writeNew(`${outputDir}/${relativePath}`, content);
    files.push({ path: relativePath, sha256: sha });
  }
  if (hasHeads) {
    const content = JSON.stringify({
      schema_version: 1,
      profile_sha256: heads[0].getString("profile_sha256"),
      version: heads[0].getInt("version"),
      history_version: heads[0].getInt("history_version"),
      snapshots: profiles.map((row) => ({
        sha256: row.getString("profile_sha256"),
        source_path: row.getString("source_path"),
      })),
    });
    writeNew(`${outputDir}/workflow-head.json`, content);
    files.push({ path: "workflow-head.json", sha256: digest(content) });
  }
  writeNew(`${outputDir}/profile.json`, profileJson);
  files.push({ path: "profile.json", sha256: digest(profileJson) });
  for (let i = 0; i < feedbackRows.length; i += 1) {
    const content = feedbackRows[i].getString("canonical_json");
    const name = `${String(i).padStart(4, "0")}.json`;
    writeNew(exportPath("profile_feedback", name), content);
    files.push({ path: `profile_feedback/${name}`, sha256: digest(content) });
  }
  for (let i = 0; i < themeRows.length; i += 1) {
    const content = themeRows[i].getString("canonical_json");
    const name = `${String(i).padStart(4, "0")}.json`;
    writeNew(exportPath("inferred_themes", name), content);
    files.push({ path: `inferred_themes/${name}`, sha256: digest(content) });
  }
  for (const row of evidenceRows) {
    const content = row.getString("payload_text");
    const name = `${row.getString("evidence_sha256")}.blob`;
    writeNew(exportPath("evidence", name), content);
    files.push({ path: `evidence/${name}`, sha256: digest(content) });
  }
  for (const row of intakeRows) {
    const content = row.getString("canonical_json");
    const name = `${row.getString("event_id")}.json`;
    writeNew(exportPath("intake_events", name), content);
    files.push({ path: `intake_events/${name}`, sha256: digest(content) });
  }
  for (const row of downloadRows) {
    const content = row.getString("canonical_json");
    const name = `${row.getString("event_id")}.json`;
    writeNew(exportPath("download_events", name), content);
    files.push({ path: `download_events/${name}`, sha256: digest(content) });
  }

  const summary = {
    schema_version: 1,
    profile_sha256: profileRecord.getString("profile_sha256"),
    counts: {
      explicit_feedback: feedbackRows.length,
      inferred_themes: themeRows.length,
      evidence: evidenceRows.length,
      intake_events: intakeRows.length,
      download_events: downloadRows.length,
    },
    intake_status_counts: statusCounts,
    resolved_uncertain_count: [...uncertainIds].filter((id) => resolvedIds.has(id)).length,
    unresolved_uncertain_count: [...uncertainIds].filter((id) => !resolvedIds.has(id)).length,
    files,
  };
  writeNew(`${outputDir}/export-manifest.json`, JSON.stringify(summary, null, 2) + "\n");
});
