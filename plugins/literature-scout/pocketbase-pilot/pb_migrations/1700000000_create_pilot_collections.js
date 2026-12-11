migrate((app) => {
  const lockedBaseCollection = (name, fields, indexes) =>
    new Collection({
      type: "base",
      name,
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      fields,
      indexes,
    });

  const text = (name) => ({ type: "text", name, required: true });
  const canonicalText = (name) => ({ type: "text", name, required: true, max: 1000000 });
  const number = (name) => ({ type: "number", name, required: true });

  const collections = [
    lockedBaseCollection(
      "profile_snapshots",
      [text("profile_sha256"), canonicalText("canonical_json"), text("source_path")],
      ["CREATE UNIQUE INDEX idx_profile_snapshots_sha256 ON profile_snapshots (profile_sha256)"]
    ),
    lockedBaseCollection(
      "profile_feedback",
      [text("profile_sha256"), number("ordinal"), canonicalText("canonical_json")],
      ["CREATE UNIQUE INDEX idx_profile_feedback_profile_ordinal ON profile_feedback (profile_sha256, ordinal)"]
    ),
    lockedBaseCollection(
      "inferred_themes",
      [text("profile_sha256"), number("ordinal"), canonicalText("canonical_json")],
      ["CREATE UNIQUE INDEX idx_inferred_themes_profile_ordinal ON inferred_themes (profile_sha256, ordinal)"]
    ),
    lockedBaseCollection(
      "evidence_blobs",
      [text("evidence_sha256"), number("byte_length"), canonicalText("payload_text"), text("source_path")],
      ["CREATE UNIQUE INDEX idx_evidence_blobs_sha256 ON evidence_blobs (evidence_sha256)"]
    ),
    lockedBaseCollection(
      "intake_events",
      [
        text("event_id"),
        text("payload_sha256"),
        text("evidence_sha256"),
        text("status"),
        text("run_id"),
        canonicalText("canonical_json"),
        text("source_path"),
      ],
      ["CREATE UNIQUE INDEX idx_intake_events_event_id ON intake_events (event_id)"]
    ),
    lockedBaseCollection(
      "download_events",
      [
        text("event_id"),
        text("payload_sha256"),
        text("evidence_sha256"),
        text("outcome"),
        text("role"),
        text("method"),
        canonicalText("canonical_json"),
        text("source_path"),
      ],
      ["CREATE UNIQUE INDEX idx_download_events_event_id ON download_events (event_id)"]
    ),
  ];

  for (const collection of collections) {
    app.save(collection);
  }
});
