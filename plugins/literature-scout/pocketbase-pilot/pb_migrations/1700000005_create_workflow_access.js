migrate((app) => {
  const profiles = app.findAllRecords("profile_snapshots");
  if (profiles.length !== 1) throw new Error("workflow_bootstrap_requires_one_profile");
  app.save(
    new Collection({
      type: "auth",
      name: "discovery_workflows",
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
      manageRule: null,
      authRule: "active = true",
      fields: [{ name: "active", type: "bool" }],
      passwordAuth: { enabled: true, identityFields: ["email"] },
      oauth2: { enabled: false },
      otp: { enabled: false },
      authToken: { duration: 3600 },
    })
  );
  const collection = new Collection({
    type: "base",
    name: "workflow_heads",
    listRule: null,
    viewRule: null,
    createRule: null,
    updateRule: null,
    deleteRule: null,
    fields: [
      { name: "name", type: "text", required: true },
      { name: "profile_sha256", type: "text", required: true },
      { name: "version", type: "number", required: true, onlyInt: true, min: 1 },
      { name: "history_version", type: "number", required: true, onlyInt: true, min: 1 },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_workflow_heads_name ON workflow_heads (name)"],
  });
  app.save(collection);
  const head = new Record(collection);
  head.load({
    name: "discovery",
    profile_sha256: profiles[0].getString("profile_sha256"),
    version: 1,
    history_version: 1,
  });
  app.save(head);
});
