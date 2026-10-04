migrate((app) => {
  const manifestPath = $os.getenv("READCUBE_PILOT_MANIFEST");
  if (!manifestPath) throw new Error("readcube_pilot_manifest_path_required");
  const manifest = JSON.parse(toString($os.readFile(manifestPath)));
  require(__hooks + "/lib/manifest.js")(app, manifest);
});
