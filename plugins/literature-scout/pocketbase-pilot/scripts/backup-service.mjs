// Briefly unload one verified LaunchAgent, take a stopped copy, and reload it.
// No force kills, retries, database replacement, or credential operations.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { validateConfig, serviceArgs, backupStopped, absolute, privateDirectory } from "./deployment.mjs";
const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
// Only fixed categories and command exit status cross into durable reports.
const commandOutcome = (result) => ({
  category: result.error
    ? "execution_error"
    : result.signal
      ? "signaled"
      : result.status === 0
        ? "succeeded"
        : "nonzero_exit",
  status: Number.isInteger(result.status) ? result.status : null,
});
export class BackupServiceError extends Error {
  constructor(message, outcomes) {
    super(message);
    this.outcomes = outcomes;
  }
}
export function backupService(config, destination, run, backup) {
  const c = validateConfig(config);
  absolute(destination);
  privateDirectory(path.dirname(destination));
  check(!fs.existsSync(destination), "backup_destination_exists");
  const parsed = run("/usr/bin/plutil", ["-convert", "json", "-o", "-", c.plist], { encoding: "utf8" });
  check(!parsed.error && parsed.status === 0, "launchagent_read_failed");
  const definition = JSON.parse(parsed.stdout);
  assert.deepEqual(definition.ProgramArguments, serviceArgs(c), "launchagent_arguments_mismatch");
  check(
    definition.Label === c.label &&
      definition.WorkingDirectory === c.working_directory &&
      definition.KeepAlive === true &&
      definition.RunAtLoad === true,
    "launchagent_identity_mismatch",
  );
  const target = `gui/${c.uid}/${c.label}`;
  const active = run("/bin/launchctl", ["print", target], { encoding: "utf8" });
  check(
    !active.error && active.status === 0 && /state = running/.test(active.stdout),
    "expected_running_service_required",
  );
  const assertIdentity = (description) => {
    const argumentsBlock = description.match(/^\s*arguments = \{\r?\n([\s\S]*?)^\s*\}/m);
    check(argumentsBlock !== null, "loaded_launchagent_arguments_unavailable");
    assert.deepEqual(
      argumentsBlock[1]
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
      serviceArgs(c),
      "loaded_launchagent_arguments_mismatch",
    );
    const working = description.match(/^\s*working directory = (.+)$/m);
    check(
      working !== null && working[1].trim() === c.working_directory,
      "loaded_launchagent_working_directory_mismatch",
    );
  };
  assertIdentity(active.stdout);
  const oldPid = active.stdout.match(/^\s*pid = ([0-9]+)$/m)?.[1];
  const waitForTeardown = () => {
    for (;;) {
      const current = run("/bin/launchctl", ["print", target], { encoding: "utf8" });
      check(!current.error, "service_teardown_inspection_failed");
      if (current.status !== 0) {
        check(/Could not find service/.test(current.stderr), "service_teardown_inspection_failed");
        return;
      }
      assertIdentity(current.stdout);
      const pid = current.stdout.match(/^\s*pid = ([0-9]+)$/m)?.[1];
      check(!oldPid || !pid || oldPid === pid, "loaded_launchagent_pid_changed");
      const pause = run("/bin/sleep", ["0.1"], { encoding: "utf8" });
      check(!pause.error && pause.status === 0, "service_teardown_wait_failed");
    }
  };
  const stopped = run("/bin/launchctl", ["bootout", target], { encoding: "utf8" });
  check(!stopped.error && stopped.status === 0, "service_stop_failed_check_status_before_retry");
  // An interrupted/failed teardown check leaves recovery to manual reconciliation.
  // Never bootstrap over a remaining or unverified registration.
  try {
    waitForTeardown();
  } catch {
    throw new BackupServiceError("service_teardown_unverified_manual_attention_required", {
      primary: { category: "teardown_unverified" },
      reload: { category: "not_attempted" },
    });
  }
  let result, problem;
  try {
    result = backup(c, destination);
  } catch (error) {
    problem = error;
  }
  // Revalidate the saved definition before dispatching recovery, even on copy failure.
  const saved = run("/usr/bin/plutil", ["-convert", "json", "-o", "-", c.plist], { encoding: "utf8" });
  let definitionUnchanged = false;
  try {
    definitionUnchanged =
      !saved.error && saved.status === 0 && JSON.stringify(JSON.parse(saved.stdout)) === JSON.stringify(definition);
  } catch {}
  const copyReasons = new Set([
    "unload_exact_launchagent_before_backup",
    "database_open_or_check_failed",
    "pinned_binary_hash_mismatch",
    "pinned_binary_version_mismatch",
    "private_owned_directory_required",
    "source_changed_during_backup",
    "recovery_state_requires_unique_backup_mapping",
    "pocketbase_storage_required",
    "backed_up_recovery_state_required",
    "isolated_clone_required",
  ]);
  const primary = {
    category: problem ? "copy_failed" : "copy_succeeded",
    ...(copyReasons.has(problem?.message) ? { reason: problem.message } : {}),
  };
  if (!definitionUnchanged)
    throw new BackupServiceError("service_restart_failed_manual_attention_required", {
      primary,
      reload: { category: "saved_identity_changed" },
    });
  const remaining = run("/bin/launchctl", ["print", target], { encoding: "utf8" });
  if (remaining.error || remaining.status === 0 || !/Could not find service/.test(remaining.stderr))
    throw new BackupServiceError("service_restart_failed_manual_attention_required", {
      primary,
      reload: { category: "registration_unverified" },
    });
  const restarted = run("/bin/launchctl", ["bootstrap", `gui/${c.uid}`, c.plist], { encoding: "utf8" });
  const reload = commandOutcome(restarted);
  if (reload.category !== "succeeded")
    throw new BackupServiceError("service_restart_failed_manual_attention_required", { primary, reload });
  if (problem)
    throw new BackupServiceError("backup_failed_service_reload_dispatched_verify_health", { primary, reload });
  return { ...result, service_reload: "dispatched", health: "requires_readback" };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    check(process.argv.length === 4, "deployment_config_and_new_backup_required");
    console.log(
      JSON.stringify(
        backupService(
          JSON.parse(fs.readFileSync(absolute(process.argv[2]), "utf8")),
          absolute(process.argv[3]),
          spawnSync,
          backupStopped,
        ),
      ),
    );
  } catch (error) {
    console.error(
      error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : "backup_preflight_failed",
    );
    process.exitCode = 1;
  }
}
