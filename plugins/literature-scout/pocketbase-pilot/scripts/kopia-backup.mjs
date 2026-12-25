// One-shot, fail-closed off-device backup. No scheduler installation or retries.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  absolute,
  canonicalPath,
  assertSeparatePaths,
  privateDirectory,
  writeNew,
  validateConfig,
  backupStopped,
  verifyBackup,
  inventory,
} from "./deployment.mjs";
import { backupService, BackupServiceError } from "./backup-service.mjs";
import { readOnePasswordCredential } from "../../skills/discovery-intake/scripts/onepassword-reader.mjs";
import { safeMessage } from "../../skills/discovery-intake/scripts/check-settings.mjs";
import { liveStore, snapshotBinding } from "../../skills/discovery-intake/scripts/pocketbase-store.mjs";

const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const exact = (value, keys) =>
  check(
    value && Object.keys(value).sort().join(",") === [...keys].sort().join(","),
    "unexpected_or_missing_config_field",
  );
const safeWord = (value) => typeof value === "string" && /^[A-Za-z0-9_.:@/-]+$/.test(value);

export function validateBackupConfig(c) {
  exact(c, [
    "schema_version",
    "execution_host",
    "deployment_config",
    "staging_root",
    "reports_root",
    "kopia_binary",
    "source_identity",
    "lan_machine",
    "repository",
    "credential_reader",
    "schedule",
    "retention",
    "verification",
    "readiness",
    "maintenance",
    "restore_drill",
  ]);
  check(c.schema_version === 1, "backup_config_version_required");
  check(
    typeof c.execution_host === "string" && /^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(c.execution_host),
    "explicit_execution_host_required",
  );
  for (const key of ["deployment_config", "staging_root", "reports_root", "kopia_binary"]) absolute(c[key]);
  check(
    typeof c.lan_machine === "string" && c.lan_machine.length > 0 && safeWord(c.source_identity),
    "explicit_source_and_lan_machine_required",
  );
  if (c.schedule !== null) {
    exact(c.schedule, ["kind", "hour", "minute", "time_zone", "enabled", "automation_id"]);
    check(
      ["launchd", "codex-heartbeat"].includes(c.schedule.kind) &&
        Number.isInteger(c.schedule.hour) &&
        c.schedule.hour >= 0 &&
        c.schedule.hour <= 23 &&
        Number.isInteger(c.schedule.minute) &&
        c.schedule.minute >= 0 &&
        c.schedule.minute <= 59 &&
        typeof c.schedule.enabled === "boolean",
      "explicit_daily_schedule_required",
    );
    check(
      typeof c.schedule.time_zone === "string" && c.schedule.time_zone.length > 0,
      "explicit_schedule_timezone_required",
    );
    check(
      c.schedule.automation_id === null ||
        (typeof c.schedule.automation_id === "string" && c.schedule.automation_id.length > 0),
      "explicit_scheduler_identity_required",
    );
    check(
      !c.schedule.enabled || c.schedule.kind === "launchd" || typeof c.schedule.automation_id === "string",
      "enabled_heartbeat_identity_required",
    );
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: c.schedule.time_zone });
    } catch {
      throw new Error("valid_schedule_timezone_required");
    }
  }
  exact(c.retention, ["daily", "weekly", "monthly", "latest", "hourly", "annual"]);
  check(
    Object.values(c.retention).every((n) => Number.isInteger(n) && n >= 0) && c.retention.daily > 0,
    "explicit_retention_required",
  );
  check(c.verification === "full-restore-manifest", "full_restore_verification_required");
  exact(c.readiness, ["mode", "probe_interval_ms"]);
  check(
    c.readiness.mode === "fresh-log-and-new-running-pid" &&
      Number.isInteger(c.readiness.probe_interval_ms) &&
      c.readiness.probe_interval_ms > 0,
    "explicit_service_readiness_required",
  );
  exact(c.maintenance, ["enabled", "mode", "safety", "owner"]);
  check(
    typeof c.maintenance.enabled === "boolean" &&
      c.maintenance.mode === "full-after-verified-backup" &&
      c.maintenance.safety === "full" &&
      typeof c.maintenance.owner === "string" &&
      /^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+$/.test(c.maintenance.owner),
    "explicit_safe_maintenance_required",
  );
  exact(c.restore_drill, ["root", "port", "label_prefix"]);
  absolute(c.restore_drill.root);
  check(
    Number.isInteger(c.restore_drill.port) &&
      c.restore_drill.port >= 1024 &&
      c.restore_drill.port <= 65535 &&
      typeof c.restore_drill.label_prefix === "string" &&
      /^[A-Za-z][A-Za-z0-9.-]+$/.test(c.restore_drill.label_prefix),
    "explicit_isolated_restore_parameters_required",
  );
  const r = c.repository;
  exact(r, [
    "lan_endpoint",
    "tailscale_endpoint",
    "bucket",
    "prefix",
    "region",
    "tls",
    "password_reference",
    "access_key_reference",
    "secret_key_reference",
    "unique_id",
  ]);
  for (const key of ["lan_endpoint", "tailscale_endpoint"])
    check(typeof r[key] === "string" && /^[A-Za-z0-9.-]+:[0-9]+$/.test(r[key]), "explicit_s3_endpoint_required");
  check(
    typeof r.bucket === "string" && /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(r.bucket),
    "explicit_s3_bucket_required",
  );
  check(
    typeof r.prefix === "string" &&
      (r.prefix === "" || /^[a-zA-Z0-9_/-]+\/$/.test(r.prefix)) &&
      typeof r.region === "string",
    "explicit_s3_namespace_required",
  );
  check(typeof r.tls === "boolean", "explicit_transport_tls_required");
  for (const key of ["password_reference", "access_key_reference", "secret_key_reference"])
    check(/^op:\/\/[a-z0-9]{26}\/[a-z0-9]{26}\/[a-zA-Z0-9_-]+$/.test(r[key]), "explicit_credential_reference_required");
  check(typeof r.unique_id === "string" && /^[a-f0-9]+$/.test(r.unique_id), "verified_repository_id_required");
  exact(c.credential_reader, ["op_binary", "security_binary", "keychain_service"]);
  absolute(c.credential_reader.op_binary);
  absolute(c.credential_reader.security_binary);
  check(
    typeof c.credential_reader.keychain_service === "string" && c.credential_reader.keychain_service.trim(),
    "credential_setting_missing: credential_reader.keychain_service",
  );
  return c;
}

export function kopiaClient(c, configFile, cache, hostname, credentials, run, environment) {
  exact(credentials, ["password", "access_key", "secret_key"]);
  check(
    Object.values(credentials).every((value) => typeof value === "string" && value.length > 0),
    "explicit_kopia_credentials_required",
  );
  // Explicit allowlist; never inherit another Kopia repository or ambient credentials.
  const env = Object.fromEntries(
    ["HOME", "USER", "LOGNAME", "PATH"]
      .filter((key) => Object.hasOwn(environment, key))
      .map((key) => [key, environment[key]]),
  );
  env.KOPIA_PASSWORD = credentials.password;
  env.AWS_ACCESS_KEY_ID = credentials.access_key;
  env.AWS_SECRET_ACCESS_KEY = credentials.secret_key;
  const common = [
    "--config-file",
    configFile,
    "--no-persist-credentials",
    "--no-use-keychain",
    "--disable-file-logging",
    "--disable-content-log",
    "--no-progress",
  ];
  const invoke = (args, json) => {
    const result = run(c.kopia_binary, [...common, ...args], {
      encoding: "utf8",
      env,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024,
    });
    check(!result.error && result.status === 0, "kopia_operation_failed_reconcile_before_retry");
    return json ? JSON.parse(result.stdout) : null;
  };
  const maintenanceScope = () => {
    const info = invoke(["maintenance", "info", "--json"], true);
    check(
      info.owner === c.maintenance.owner && info.quick?.enabled === false && info.full?.enabled === false,
      "maintenance_owner_or_automatic_schedule_mismatch",
    );
  };
  return {
    connect() {
      check(!fs.existsSync(configFile), "new_kopia_config_required");
      const r = c.repository;
      try {
        invoke(
          [
            "repository",
            "connect",
            "s3",
            "--bucket",
            r.bucket,
            "--endpoint",
            hostname === c.lan_machine ? r.lan_endpoint : r.tailscale_endpoint,
            "--region",
            r.region,
            "--prefix",
            r.prefix,
            "--access-key=",
            "--secret-access-key=",
            "--session-token=",
            r.tls ? "--no-disable-tls" : "--disable-tls",
            "--no-disable-tls-verification",
            "--cache-directory",
            cache,
            "--no-check-for-updates",
            "--no-enable-actions",
          ],
          false,
        );
      } finally {
        // Empty flags override CLI binding; backend EnvAWS supplies auth. Inspect
        // even on failed connect; never retain an accidentally secret-bearing file.
        if (fs.existsSync(configFile)) {
          const stat = fs.lstatSync(configFile);
          check(stat.isFile() && !stat.isSymbolicLink(), "regular_new_kopia_config_required");
          const stored = fs.readFileSync(configFile, "utf8");
          if (
            Object.values(credentials).some(
              (value) => typeof value === "string" && value.length > 0 && stored.includes(value),
            )
          ) {
            const current = fs.lstatSync(configFile);
            check(current.ino === stat.ino && current.dev === stat.dev, "kopia_config_identity_changed");
            fs.unlinkSync(configFile);
            throw new Error("credential_persisted_in_new_kopia_config_removed");
          }
        }
      }
      const status = invoke(["repository", "status", "--json"], true);
      check(status.uniqueIDHex === r.unique_id, "repository_identity_mismatch");
      check(
        status.contentFormat?.encryption === "AES256-GCM-HMAC-SHA256" ||
          status.contentFormat?.encryption === "CHACHA20-POLY1305-HMAC-SHA256",
        "encrypted_repository_required",
      );
      maintenanceScope();
    },
    create(directory, id) {
      return invoke(
        [
          "snapshot",
          "create",
          directory,
          "--override-source",
          c.source_identity,
          "--pin",
          `readcube-${id}`,
          "--description",
          `readcube-${id}`,
          "--fail-fast",
          "--force-hash=100",
          "--json",
        ],
        true,
      );
    },
    policy() {
      invoke(
        [
          "policy",
          "set",
          c.source_identity,
          ...Object.entries(c.retention).map(([period, count]) => `--keep-${period}=${count}`),
          "--ignore-identical-snapshots=false",
          "--manual",
          "--ignore-file-errors=false",
          "--ignore-dir-errors=false",
          "--ignore-unknown-types=false",
          "--ignore-cache-dirs=false",
        ],
        false,
      );
    },
    unpin(snapshot, id, root) {
      invoke(["snapshot", "pin", snapshot, "--remove", `readcube-${id}`], false);
      // Updating pins replaces the manifest ID; do not report the deleted old ID.
      const snapshots = invoke(["snapshot", "list", c.source_identity, "--all", "--show-identical", "--json"], true);
      check(Array.isArray(snapshots), "snapshot_list_required");
      const matches = snapshots.filter(
        (s) => s.description === `readcube-${id}` && s.rootEntry?.obj === root && !s.incomplete,
      );
      check(
        matches.length === 1 &&
          typeof matches[0].id === "string" &&
          /^[a-f0-9]+$/.test(matches[0].id) &&
          !matches[0].pins?.includes(`readcube-${id}`),
        "unpin_readback_mismatch",
      );
      return matches[0].id;
    },
    restore(root, destination) {
      check(!fs.existsSync(destination), "new_restore_directory_required");
      invoke(
        [
          "snapshot",
          "restore",
          root,
          destination,
          "--no-overwrite-files",
          "--no-overwrite-directories",
          "--no-overwrite-symlinks",
          "--no-ignore-errors",
          "--no-delete-extra",
        ],
        false,
      );
    },
    maintenance() {
      check(c.maintenance.enabled, "maintenance_not_enabled");
      maintenanceScope();
      invoke(["maintenance", "run", "--full", "--safety=full"], false);
    },
  };
}

export function preflight(c) {
  validateBackupConfig(c);
  for (const root of [c.staging_root, c.reports_root]) {
    privateDirectory(root);
    check(canonicalPath(root) === root, "symlinked_backup_root");
  }
  assertSeparatePaths(c.staging_root, c.reports_root);
  const deployment = validateConfig(read(c.deployment_config));
  const sources = [
    deployment.data,
    deployment.hooks,
    deployment.migrations,
    deployment.public,
    deployment.skill_directory,
    ...deployment.additional_state.map((s) => s.path),
  ];
  for (const root of [c.staging_root, c.reports_root])
    for (const source of [
      ...sources,
      c.deployment_config,
      deployment.settings,
      deployment.provision,
      deployment.binary,
      deployment.plist,
    ])
      assertSeparatePaths(root, source);
  return deployment;
}

export function loadCredentials(c) {
  return Object.fromEntries(
    [
      ["password", "password_reference"],
      ["access_key", "access_key_reference"],
      ["secret_key", "secret_key_reference"],
    ].map(([key, reference]) => [
      key,
      readOnePasswordCredential(c.repository[reference], spawnSync, process.env, c.credential_reader),
    ]),
  );
}

export function assertExecutionHost(c, hostname) {
  validateBackupConfig(c);
  check(hostname === c.execution_host, "backup_execution_host_mismatch");
}

export function removeOwnedRun(directory, root, identity) {
  check(path.dirname(directory) === root && canonicalPath(directory) === directory, "cleanup_scope_mismatch");
  privateDirectory(directory);
  const stat = fs.lstatSync(directory);
  check(stat.ino === identity.ino && stat.dev === identity.dev, "cleanup_identity_mismatch");
  // Reject unexpected symlinks and special files before recursive deletion.
  inventory(directory);
  fs.rmSync(directory, { recursive: true });
}

export function restartMarker(deployment, run) {
  const log = path.join(deployment.logs, "stdout.log"),
    stat = fs.lstatSync(log);
  check(stat.isFile() && !stat.isSymbolicLink(), "regular_service_log_required");
  const active = run("/bin/launchctl", ["print", `gui/${deployment.uid}/${deployment.label}`], { encoding: "utf8" });
  const pid = active.stdout?.match(/^\s*pid = ([0-9]+)$/m)?.[1];
  check(
    !active.error && active.status === 0 && pid && /state = running/.test(active.stdout),
    "running_service_pid_required",
  );
  return { log, ino: stat.ino, dev: stat.dev, offset: stat.size, pid };
}

export async function waitForRestart(deployment, marker, readiness, run) {
  // Probe cadence is explicit; this has no deadline and never restarts anything.
  // A hung startup leaves the run waiting with its lock and evidence intact.
  await new Promise((resolve, reject) => {
    const probe = () => {
      try {
        const stat = fs.lstatSync(marker.log);
        check(
          stat.isFile() &&
            !stat.isSymbolicLink() &&
            stat.ino === marker.ino &&
            stat.dev === marker.dev &&
            stat.size >= marker.offset,
          "service_log_replaced_or_truncated",
        );
        const active = run("/bin/launchctl", ["print", `gui/${deployment.uid}/${deployment.label}`], {
          encoding: "utf8",
        });
        check(!active.error && active.status === 0, "reloaded_service_not_registered");
        const exit = active.stdout.match(/^\s*last exit code = ([0-9]+)$/m)?.[1];
        check(exit === undefined || exit === "0", "reloaded_service_failed");
        const pid = active.stdout.match(/^\s*pid = ([0-9]+)$/m)?.[1];
        const fresh = fs.readFileSync(marker.log).subarray(marker.offset).toString("utf8");
        if (
          pid &&
          pid !== marker.pid &&
          /state = running/.test(active.stdout) &&
          fresh.includes(`Server started at http://127.0.0.1:${deployment.port}`)
        ) {
          clearInterval(timer);
          resolve();
        }
      } catch (error) {
        clearInterval(timer);
        reject(error);
      }
    };
    const timer = setInterval(probe, readiness.probe_interval_ms);
    probe();
  });
}

export async function runBackup(c, dependencies) {
  assertExecutionHost(c, dependencies.hostname);
  const deployment = preflight(c),
    id = randomUUID();
  const lock = path.join(c.staging_root, "backup.lock");
  writeNew(lock, JSON.stringify({ run_id: id, pid: process.pid, host: dependencies.hostname }) + "\n", 0o600);
  const lockIdentity = fs.lstatSync(lock);
  const releaseLock = () => {
    const current = fs.lstatSync(lock);
    check(
      current.isFile() &&
        !current.isSymbolicLink() &&
        current.ino === lockIdentity.ino &&
        current.dev === lockIdentity.dev &&
        read(lock).run_id === id,
      "lock_identity_mismatch",
    );
    fs.unlinkSync(lock);
  };
  // Crashes and failures after an external mutation retain the lock.
  const directory = path.join(c.staging_root, `run-${id}`);
  const snapshot = path.join(directory, "snapshot"),
    restored = path.join(directory, "restored");
  let identity;
  let mutationStarted = false;
  const payload = path.join(snapshot, "stopped-copy");
  let sequence = 0;
  const record = (phase, details) =>
    writeNew(
      path.join(c.reports_root, `${id}-${String(sequence++).padStart(2, "0")}-${phase}.json`),
      JSON.stringify({ run_id: id, phase, time: new Date().toISOString(), directory, ...details }, null, 2) + "\n",
      0o600,
    );
  try {
    fs.mkdirSync(directory, { mode: 0o700 });
    identity = fs.lstatSync(directory);
    fs.mkdirSync(snapshot, { mode: 0o700 });
    record("started", {});
    const credentials = dependencies.credentials(c);
    const writer = dependencies.client(
      c,
      path.join(directory, "writer.config"),
      path.join(directory, "writer-cache"),
      dependencies.hostname,
      credentials,
    );
    writer.connect();
    // Policy changes the repository; even an uncertain failure must be reconciled.
    mutationStarted = true;
    writer.policy();
    const before = await dependencies.state(deployment);
    writeNew(path.join(snapshot, "expected-state.json"), JSON.stringify(before) + "\n", 0o600);
    writeNew(path.join(snapshot, "readcube-backup.json"), JSON.stringify(c, null, 2) + "\n", 0o600);
    const marker = dependencies.restartMarker(deployment);
    record("stopping-service", {});
    dependencies.backup(deployment, payload);
    record("awaiting-service-readiness", {});
    await dependencies.waitForRestart(deployment, marker, c.readiness);
    assert.deepEqual(await dependencies.state(deployment), before, "reloaded_service_state_mismatch");
    const saved = dependencies.verify(payload);
    writeNew(
      path.join(snapshot, "bundle-manifest.json"),
      JSON.stringify({ schema_version: 1, files: inventory(snapshot) }, null, 2) + "\n",
      0o600,
    );
    const created = writer.create(snapshot, id);
    check(
      created &&
        typeof created.id === "string" &&
        /^[a-f0-9]+$/.test(created.id) &&
        typeof created.rootEntry?.obj === "string" &&
        /^[a-z0-9]+$/.test(created.rootEntry.obj) &&
        !created.incomplete,
      "complete_snapshot_identity_required",
    );
    record("uploaded", { snapshot_id: created.id, root_id: created.rootEntry.obj });
    // A distinct empty cache makes this a repository readback, not a local cache check.
    const reader = dependencies.client(
      c,
      path.join(directory, "reader.config"),
      path.join(directory, "reader-cache"),
      dependencies.hostname,
      credentials,
    );
    reader.connect();
    reader.restore(created.rootEntry.obj, restored);
    assert.deepEqual(dependencies.verify(path.join(restored, "stopped-copy")), saved, "restored_manifest_mismatch");
    assert.deepEqual(inventory(restored), inventory(snapshot), "restored_bytes_mismatch");
    assert.deepEqual(await dependencies.state(deployment), before, "reloaded_service_state_mismatch");
    record("verified", { snapshot_id: created.id, root_id: created.rootEntry.obj, files: saved.files.length });
    const finalId = writer.unpin(created.id, id, created.rootEntry.obj);
    record("retention-eligible", { snapshot_id: finalId, root_id: created.rootEntry.obj });
    if (c.maintenance.enabled) {
      writer.maintenance();
      record("maintenance-complete", { safety: c.maintenance.safety });
    }
    removeOwnedRun(directory, c.staging_root, identity);
    releaseLock();
    record("complete", { snapshot_id: finalId, root_id: created.rootEntry.obj, staging_removed: true });
    return {
      status: "verified",
      run_id: id,
      snapshot_id: finalId,
      root_id: created.rootEntry.obj,
      staging_removed: true,
    };
  } catch (error) {
    // A code, optionally followed by setting names (`credential_read_unavailable: credential_reader.keychain_service`).
    const reason = safeMessage(error, "backup_phase_failed");
    record("attention-required", {
      reason,
      ...(error instanceof BackupServiceError ? { service_outcomes: error.outcomes } : {}),
      action: mutationStarted
        ? "reconcile_service_repository_and_staging_before_retry"
        : "correct_early_failure_before_retry",
    });
    if (!mutationStarted) {
      releaseLock();
      throw new Error("backup_not_completed_staging_retained_lock_released");
    }
    throw new Error("backup_not_completed_staging_and_lock_retained");
  }
}

async function state(deployment) {
  const settings = read(deployment.settings),
    base = `http://127.0.0.1:${deployment.port}`;
  check(settings.workflow_state.storage.base_url === base, "local_service_settings_required");
  check((await fetch(base + "/api/health", { redirect: "error" })).status === 200, "service_health_failed");
  check(
    (await fetch(base + "/api/collections/intake_events/records", { redirect: "error" })).status === 403,
    "anonymous_access_not_denied",
  );
  const snapshot = await (await liveStore(settings)).snapshot();
  return { ...snapshot, storage_binding: snapshotBinding(snapshot) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    check(process.argv.length === 3, "explicit_backup_config_required");
    const c = validateBackupConfig(read(absolute(process.argv[2])));
    const result = await runBackup(c, {
      hostname: os.hostname(),
      credentials: loadCredentials,
      client: (...args) => kopiaClient(...args, spawnSync, process.env),
      state,
      restartMarker: (deployment) => restartMarker(deployment, spawnSync),
      waitForRestart: (deployment, marker, readiness) => waitForRestart(deployment, marker, readiness, spawnSync),
      backup: (deployment, destination) => backupService(deployment, destination, spawnSync, backupStopped),
      verify: verifyBackup,
    });
    console.log(JSON.stringify(result));
  } catch {
    console.error("backup_failed; inspect private reports and reconcile service, lock and staging before retrying");
    process.exitCode = 1;
  }
}
