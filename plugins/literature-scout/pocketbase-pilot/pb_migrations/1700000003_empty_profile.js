migrate((app) => {
  const content = JSON.stringify({ schema_version: 1, feedback: [], themes: [] });
  require(__hooks + "/lib/manifest.js")(app, {
    schema_version: 1,
    profile: { path: $os.getenv("SCOUT_PROFILE_PATH"), content, sha256: $security.sha256(content) },
    evidence: [],
    intake_events: [],
    download_events: [],
  });
});
