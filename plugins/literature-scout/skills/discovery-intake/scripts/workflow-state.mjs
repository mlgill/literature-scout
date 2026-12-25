#!/usr/bin/env node
// Explicit private snapshot export and user-directed profile CAS. Never updates preferences by inference.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { liveStore, validateStorage, digest, snapshotBinding } from "./pocketbase-store.mjs";
import { writeNew } from "./intake-workflow.mjs";
import { readDiscoverySettings } from "./discovery-window.mjs";
async function main() {
  const [command, ...args] = process.argv.slice(2);
  const settings = readDiscoverySettings();
  if (validateStorage(settings).backend !== "pocketbase") throw new Error("pocketbase_backend_required");
  const store = await liveStore(settings);
  if (command === "snapshot" && args.length === 1) {
    const snapshot = await store.snapshot();
    writeNew(args[0], { ...snapshot, storage_binding: snapshotBinding(snapshot) });
  } else if (command === "profile" && args.length === 2) {
    // The request contains explicit expected_head from a prior snapshot, never silently refreshed.
    const request = JSON.parse(fs.readFileSync(args[0], "utf8"));
    if (fs.existsSync(args[1])) throw new Error("output_already_exists");
    if (
      typeof request.profile_path !== "string" ||
      !path.isAbsolute(request.profile_path) ||
      typeof request.profile_source_path !== "string" ||
      !path.isAbsolute(request.profile_source_path)
    )
      throw new Error("explicit_profile_paths_required");
    const bytes = fs.readFileSync(request.profile_path),
      content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!Buffer.from(content).equals(bytes)) throw new Error("profile_not_roundtripping_utf8");
    const after = await store.updateProfile(
      { path: request.profile_source_path, content, sha256: digest(bytes) },
      request.expected_head,
    );
    writeNew(args[1], { head: after.head, profile: after.profile, storage_binding: snapshotBinding(after) });
  } else throw new Error("usage_snapshot_NEW_OUTPUT_or_profile_REQUEST_NEW_OUTPUT");
  console.log("workflow_state_verified");
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main().catch((error) => {
    console.error(
      error?.message === "pocketbase_credential_unavailable"
        ? "Workflow login unavailable. Check the configured credentials."
        : "workflow_state_failed; inspect private inputs or reconcile the exact profile hash before retrying",
    );
    process.exitCode = 1;
  });
