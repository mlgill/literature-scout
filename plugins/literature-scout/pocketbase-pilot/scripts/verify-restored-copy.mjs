// Start only an explicitly separate loopback clone for read-only parity checks.
// Stops the child it starts; does not load launchd or change the active settings.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import {
  absolute,
  validateConfig,
  verifyBinary,
  serviceArgs,
  writeNew,
  privateDirectory,
  verifyBackup,
  assertSeparatePaths,
  assertStopped,
  restoredSettings,
} from "./deployment.mjs";
import { liveStore, snapshotBinding } from "../../skills/readcube-discovery-intake/scripts/pocketbase-store.mjs";
const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
export function recoveryInputs(clonePath, backup) {
  verifyBackup(backup);
  const c = validateConfig(JSON.parse(fs.readFileSync(clonePath))),
    original = validateConfig(JSON.parse(fs.readFileSync(path.join(backup, "deployment.json"))));
  check(c.port !== original.port && c.label !== original.label, "isolated_clone_required");
  assertSeparatePaths(c.data, original.data);
  assertSeparatePaths(c.data, backup);
  privateDirectory(c.data);
  assertStopped(c);
  const settings = JSON.parse(fs.readFileSync(c.settings));
  const saved = JSON.parse(fs.readFileSync(path.join(backup, "workflow-settings.json")));
  const expected = restoredSettings(saved, original, c.working_directory),
    backedUp = restoredSettings(saved, original, backup);
  for (const key of ["runs", "accepted_baseline"])
    check(settings.workflow_state[key] === expected.workflow_state[key], "restored_state_path_mismatch");
  const baselineBytes = fs.readFileSync(backedUp.workflow_state.accepted_baseline);
  assert.deepEqual(
    fs.readFileSync(settings.workflow_state.accepted_baseline),
    baselineBytes,
    "restored_baseline_bytes_mismatch",
  );
  return { c, settings, baselineBytes };
}
async function main() {
  check(process.argv.length === 6, "clone_config_backup_directory_expected_snapshot_new_report_required");
  const [clonePath, backup, expectedPath, report] = process.argv.slice(2).map(absolute);
  const { c, settings, baselineBytes } = recoveryInputs(clonePath, backup);
  privateDirectory(path.dirname(report));
  check(!fs.existsSync(report), "new_report_required");
  verifyBinary(c.binary);
  const base = `http://127.0.0.1:${c.port}`;
  check(settings.workflow_state.storage.base_url === base, "clone_settings_target_mismatch");
  const expected = JSON.parse(fs.readFileSync(expectedPath));
  const args = serviceArgs(c),
    child = spawn(args[0], args.slice(1), { env: { PATH: process.env.PATH }, stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(child, "close");
  try {
    await new Promise((resolve, reject) => {
      let output = "";
      const consume = (bytes) => {
        output += bytes.toString();
        if (output.includes("Server started at")) resolve();
      };
      child.stdout.on("data", consume);
      child.stderr.on("data", consume);
      child.once("error", reject);
      child.once("close", () => reject(new Error("clone_start_failed")));
    });
    check((await fetch(base + "/api/health", { redirect: "error" })).status === 200, "clone_health_failed");
    check(
      (await fetch(base + "/api/collections/intake_events/records", { redirect: "error" })).status === 403,
      "anonymous_access_not_denied",
    );
    const store = await liveStore(settings),
      snapshot = await store.snapshot();
    assert.deepEqual(
      { ...snapshot, storage_binding: snapshotBinding(snapshot) },
      expected,
      "restored_workflow_state_mismatch",
    );
    const accepted = settings.workflow_state.accepted_baseline;
    check(
      typeof accepted === "string" && accepted.startsWith(c.working_directory + path.sep),
      "restored_baseline_path_required",
    );
    const baseline = JSON.parse(fs.readFileSync(accepted));
    check(
      baseline.member_count === baseline.papers.length &&
        baseline.papers.every((p) => Array.isArray(p.user_data?.tags)),
      "restored_baseline_invalid",
    );
    assert.deepEqual(fs.readFileSync(accepted), baselineBytes, "restored_baseline_bytes_mismatch");
    verifyBackup(backup);
    const result = {
      status: "verified",
      head: snapshot.head,
      intake_events: snapshot.intake_events.length,
      download_events: snapshot.download_events.length,
      evidence: snapshot.evidence.length,
      baseline_papers: baseline.member_count,
      tag_assignments: baseline.tag_assignments,
      checks: [
        "Authenticated clone matches exact pre-backup workflow snapshot",
        "Anonymous collection access denied",
        "Accepted paper/tag baseline matches verified backup bytes",
      ],
      scope: "Read-only clone verification; no provider/library mutations or second discovery runner",
    };
    writeNew(report, JSON.stringify(result, null, 2) + "\n", 0o600);
    console.log(JSON.stringify(result));
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await closed;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  main().catch(() => {
    console.error("restore_verification_failed; clone was not promoted");
    process.exitCode = 1;
  });
