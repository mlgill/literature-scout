const applyManifest = require(__hooks + "/lib/manifest.js");
const intakeContinuation = require(__hooks + "/lib/intake-continuation.js");
const need = (value, code) => {
  if (!value) throw new Error(code);
};
const find = (app, collection, field, value) => {
  const rows = app.findRecordsByFilter(collection, `${field} = {:value}`, "", 1, 0, { value });
  return rows.length ? rows[0] : null;
};
const headValue = (head) => ({
  profile_sha256: head.getString("profile_sha256"),
  version: head.getInt("version"),
  history_version: head.getInt("history_version"),
});
const profileValue = (app, head) => {
  const row = find(app, "profile_snapshots", "profile_sha256", head.getString("profile_sha256"));
  need(row, "workflow_profile_missing");
  return {
    path: row.getString("source_path"),
    sha256: row.getString("profile_sha256"),
    content: row.getString("canonical_json"),
  };
};
const eventRows = (app, name, fields) =>
  app
    .findAllRecords(name)
    .map((row) => {
      const item = {
        event_id: row.getString("event_id"),
        path: row.getString("source_path"),
        sha256: row.getString("payload_sha256"),
        content: row.getString("canonical_json"),
      };
      for (const field of fields) item[field] = row.getString(field);
      return item;
    })
    .sort((a, b) => a.event_id.localeCompare(b.event_id));
const evidenceRows = (app) =>
  app
    .findAllRecords("evidence_blobs")
    .map((row) => ({
      path: row.getString("source_path"),
      sha256: row.getString("evidence_sha256"),
      content: row.getString("payload_text"),
      byte_length: row.getInt("byte_length"),
    }))
    .sort((a, b) => a.sha256.localeCompare(b.sha256));
const snapshot = (app, head) => ({
  schema_version: 1,
  head: headValue(head),
  profile: profileValue(app, head),
  evidence: evidenceRows(app),
  intake_events: eventRows(app, "intake_events", ["status", "run_id"]),
  download_events: eventRows(app, "download_events", ["outcome", "role", "method"]),
});

function append(app, head, input) {
  need(
    input.schema_version === 1 &&
      Array.isArray(input.evidence) &&
      Array.isArray(input.intake_events) &&
      Array.isArray(input.download_events),
    "append_schema_invalid"
  );
  need(
    Number.isInteger(input.expected_history_version) && Number.isInteger(input.expected_profile_version),
    "append_expected_versions_required"
  );
  const incoming = [...input.intake_events, ...input.download_events];
  need(incoming.length > 0, "append_events_required");
  const values = incoming.map((row) => JSON.parse(row.content));
  for (let i = 0; i < incoming.length; i++) {
    need(incoming[i].event_id === values[i].event_id, "append_event_id_mismatch");
    need([1, 2].includes(values[i].schema_version), "event_schema_invalid");
  }
  for (const item of input.evidence)
    need(
      values.some((value) => value.evidence_sha256 === item.sha256),
      "unreferenced_evidence"
    );
  need(new Set(input.evidence.map((item) => item.sha256)).size === input.evidence.length, "duplicate_evidence_sha256");
  let changed = false;
  for (const [collection, rows] of [
    ["intake_events", input.intake_events],
    ["download_events", input.download_events],
  ]) {
    for (const row of rows) {
      const old = find(app, collection, "event_id", row.event_id);
      if (!old) changed = true;
      else
        need(
          old.getString("canonical_json") === row.content && old.getString("payload_sha256") === row.sha256,
          "immutable_event_conflict"
        );
    }
  }
  for (const item of input.evidence) if (!find(app, "evidence_blobs", "evidence_sha256", item.sha256)) changed = true;
  if (changed)
    need(
      input.expected_history_version === head.getInt("history_version") &&
        input.expected_profile_version === head.getInt("version"),
      "workflow_version_conflict"
    );

  const storedDownloads = eventRows(app, "download_events", ["outcome", "role", "method"]);
  const mergedDownloads = new Map(storedDownloads.map((row) => [row.event_id, row]));
  const newDownloadIds = input.download_events
    .filter((row) => !mergedDownloads.has(row.event_id))
    .map((row) => row.event_id);
  for (const row of input.download_events) mergedDownloads.set(row.event_id, row);
  applyManifest.validateDownloads(
    [...mergedDownloads.values()],
    (text) => $security.sha256(text),
    newDownloadIds,
    new Date().toISOString()
  );

  const stored = app.findAllRecords("intake_events").map((row) => JSON.parse(row.getString("canonical_json")));
  const newIntake = input.intake_events
    .map((row) => JSON.parse(row.content))
    .filter((value) => !stored.some((old) => old.event_id === value.event_id));
  for (const value of newIntake) {
    need(
      Array.isArray(value.keys) &&
        value.keys.length > 0 &&
        new Set(value.keys).size === value.keys.length &&
        value.keys.every(applyManifest.canonicalKey),
      "intake_identity_invalid"
    );
    need(
      Array.isArray(value.resolves) && new Set(value.resolves).size === value.resolves.length,
      "intake_resolution_invalid"
    );
    for (const id of value.resolves) {
      const target = [...stored, ...newIntake].find((item) => item.event_id === id);
      need(
        target && target.event_id !== value.event_id && ["pending", "outcome_unknown"].includes(target.status),
        "intake_resolution_target_invalid"
      );
    }
  }
  const allEvidence = evidenceRows(app);
  const bySha = new Map(allEvidence.map((item) => [item.sha256, item]));
  for (const item of input.evidence) {
    const old = bySha.get(item.sha256);
    if (old)
      need(
        old.content === item.content && old.path === item.path && old.byte_length === item.byte_length,
        "evidence_immutable_blob_conflict"
      );
    bySha.set(item.sha256, item);
  }
  const intakeRows = new Map(eventRows(app, "intake_events", ["status", "run_id"]).map((row) => [row.event_id, row]));
  for (const row of input.intake_events) intakeRows.set(row.event_id, row);
  intakeContinuation.validateAppend(
    [...intakeRows.values()],
    [...bySha.values()],
    newIntake.map((value) => value.event_id),
    (text) => $security.sha256(text)
  );
  applyManifest(app, {
    schema_version: 1,
    profile: profileValue(app, head),
    evidence: [...bySha.values()],
    intake_events: input.intake_events,
    download_events: input.download_events,
  });
  if (changed) {
    head.set("history_version", head.getInt("history_version") + 1);
    app.save(head);
  }
  return {
    schema_version: 1,
    head: headValue(head),
    event_ids: values.map((value) => value.event_id),
    replayed: !changed,
  };
}

function updateProfile(app, head, input) {
  need(
    Number.isInteger(input.expected_version) &&
      typeof input.expected_profile_sha256 === "string" &&
      input.profile &&
      typeof input.profile.content === "string",
    "profile_update_schema_invalid"
  );
  need($security.sha256(input.profile.content) === input.profile.sha256, "profile_digest_mismatch");
  const current = profileValue(app, head);
  if (current.sha256 === input.profile.sha256) {
    need(
      current.content === input.profile.content && current.path === input.profile.path,
      "profile_immutable_snapshot_conflict"
    );
    return { schema_version: 1, head: headValue(head), profile: current, replayed: true };
  }
  need(
    input.expected_version === head.getInt("version") && input.expected_profile_sha256 === current.sha256,
    "profile_version_conflict"
  );
  applyManifest(app, {
    schema_version: 1,
    profile: input.profile,
    evidence: [],
    intake_events: [],
    download_events: [],
  });
  head.set("profile_sha256", input.profile.sha256);
  head.set("version", head.getInt("version") + 1);
  app.save(head);
  return { schema_version: 1, head: headValue(head), profile: profileValue(app, head), replayed: false };
}

module.exports.handle = (e, operation) => {
  if (
    !e.auth ||
    e.auth.isSuperuser() ||
    e.auth.collection().name !== "discovery_workflows" ||
    !e.auth.getBool("active")
  )
    return e.json(403, { code: "workflow_access_denied" });
  try {
    const input = operation === "snapshot" ? null : e.requestInfo().body;
    let result;
    e.app.runInTransaction((app) => {
      const auth = app.findRecordById("discovery_workflows", e.auth.id);
      need(auth.getBool("active"), "workflow_access_denied");
      const head = find(app, "workflow_heads", "name", "discovery");
      need(head, "workflow_head_missing");
      result =
        operation === "snapshot"
          ? snapshot(app, head)
          : operation === "append"
            ? append(app, head, input)
            : updateProfile(app, head, input);
    });
    e.response.header().set("Cache-Control", "no-store");
    return e.json(200, result);
  } catch (error) {
    // Never echo a payload, database error, password, or auth token.
    const message = String(error.message);
    const known = /^[a-z][a-z0-9_]+$/.test(message);
    const code = known ? message : "workflow_request_failed";
    return e.json(code === "workflow_access_denied" ? 403 : code.includes("conflict") ? 409 : known ? 400 : 500, {
      code,
    });
  }
};
