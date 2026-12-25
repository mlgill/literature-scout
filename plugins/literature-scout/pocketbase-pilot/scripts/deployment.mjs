// Mac deployment artifacts and stopped-copy recovery. Never starts, stops,
// replaces, or migrates an existing service. All output directories are new.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
const pilot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(fs.readFileSync(path.join(pilot, "runtime-lock.json"), "utf8"));
const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function absolute(value) {
  check(
    typeof value === "string" && path.isAbsolute(value) && path.normalize(value) === value,
    "normalized_absolute_path_required",
  );
  return value;
}
export function canonicalPath(value) {
  absolute(value);
  try {
    return fs.realpathSync(value);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    // Do not reinterpret a dangling symlink as an absent ordinary directory.
    try {
      fs.lstatSync(value);
      throw new Error("unresolved_symlink");
    } catch (statError) {
      if (statError.code !== "ENOENT") throw statError;
    }
    return path.join(canonicalPath(path.dirname(value)), path.basename(value));
  }
}
export function assertSeparatePaths(left, right) {
  const a = canonicalPath(left),
    b = canonicalPath(right);
  check(a !== b && !a.startsWith(b + path.sep) && !b.startsWith(a + path.sep), "isolated_clone_required");
}
export function restoredSettings(settings, original, destination) {
  absolute(destination);
  const result = structuredClone(settings);
  for (const key of ["runs", "accepted_baseline"]) {
    const value = absolute(settings.workflow_state[key]);
    const matches = original.additional_state.filter(
      (item) => value === item.path || value.startsWith(item.path + path.sep),
    );
    check(matches.length === 1, "recovery_state_requires_unique_backup_mapping");
    const item = matches[0];
    result.workflow_state[key] = path.join(destination, "state-" + item.name, path.relative(item.path, value));
  }
  return result;
}
export function writeNew(file, content, mode) {
  const fd = fs.openSync(file, "wx", mode);
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
export function privateDirectory(directory) {
  absolute(directory);
  const s = fs.lstatSync(directory);
  check(
    s.isDirectory() && !s.isSymbolicLink() && (s.mode & 0o077) === 0 && s.uid === process.getuid(),
    "private_owned_directory_required",
  );
}
export function newDirectory(directory) {
  absolute(directory);
  privateDirectory(path.dirname(directory));
  fs.mkdirSync(directory, { mode: 0o700 });
}
export function inventory(root) {
  const records = [];
  function walk(directory) {
    for (const entry of fs
      .readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name),
        stat = fs.lstatSync(file);
      check(!stat.isSymbolicLink(), "symlink_in_backup_scope");
      if (stat.isDirectory()) walk(file);
      else {
        check(stat.isFile(), "non_regular_backup_file");
        records.push({ path: path.relative(root, file), bytes: stat.size, sha256: digest(fs.readFileSync(file)) });
      }
    }
  }
  check(fs.lstatSync(root).isDirectory() && !fs.lstatSync(root).isSymbolicLink(), "directory_required");
  walk(root);
  return records;
}
export function copyTree(source, destination) {
  check(fs.lstatSync(source).isDirectory() && !fs.lstatSync(source).isSymbolicLink(), "directory_required");
  newDirectory(destination);
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name),
      to = path.join(destination, entry.name),
      stat = fs.lstatSync(from);
    check(!stat.isSymbolicLink(), "symlink_in_copy_scope");
    if (stat.isDirectory()) copyTree(from, to);
    else {
      check(stat.isFile(), "non_regular_copy_file");
      writeNew(to, fs.readFileSync(from), 0o600);
    }
  }
  assert.deepEqual(inventory(destination), inventory(source), "copied_tree_mismatch");
}
export function validateConfig(c) {
  check(
    c?.schema_version === 1 && Number.isInteger(c.port) && c.port >= 1024 && c.port <= 65535,
    "explicit_service_port_required",
  );
  check(
    typeof c.label === "string" &&
      /^[a-zA-Z][a-zA-Z0-9.-]+$/.test(c.label) &&
      Number.isInteger(c.uid) &&
      c.uid === process.getuid(),
    "explicit_local_service_identity_required",
  );
  for (const key of [
    "binary",
    "data",
    "hooks",
    "migrations",
    "public",
    "logs",
    "working_directory",
    "plist",
    "settings",
    "skill_directory",
    "provision",
  ])
    absolute(c[key]);
  check(Array.isArray(c.origins) && c.origins.length >= 1, "explicit_origins_required");
  for (const value of c.origins) {
    const url = new URL(value);
    check(
      url.origin === value &&
        !url.username &&
        !url.password &&
        (url.protocol === "https:" || (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname))),
      "invalid_origin",
    );
  }
  check(
    Array.isArray(c.additional_state) &&
      c.additional_state.every((r) => /^[a-z][a-z0-9-]+$/.test(r.name) && absolute(r.path)),
    "explicit_additional_state_required",
  );
  check(
    new Set(c.additional_state.map((r) => r.name)).size === c.additional_state.length,
    "duplicate_additional_state_name",
  );
  return c;
}
export function serviceArgs(c) {
  validateConfig(c);
  return [
    c.binary,
    "serve",
    `--http=127.0.0.1:${c.port}`,
    `--dir=${c.data}`,
    `--migrationsDir=${c.migrations}`,
    `--hooksDir=${c.hooks}`,
    `--publicDir=${c.public}`,
    "--automigrate=0",
    "--hooksWatch=0",
    `--origins=${c.origins.join(",")}`,
  ];
}
export function plist(c) {
  const escape = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>${escape(c.label)}</string>\n<key>ProgramArguments</key><array>${serviceArgs(
    c,
  )
    .map((v) => `<string>${escape(v)}</string>`)
    .join(
      "",
    )}</array>\n<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>\n<key>WorkingDirectory</key><string>${escape(c.working_directory)}</string>\n<key>StandardOutPath</key><string>${escape(path.join(c.logs, "stdout.log"))}</string>\n<key>StandardErrorPath</key><string>${escape(path.join(c.logs, "stderr.log"))}</string>\n<key>Umask</key><integer>63</integer>\n</dict></plist>\n`;
}
export function verifyBinary(binary) {
  absolute(binary);
  const stat = fs.lstatSync(binary);
  check(stat.isFile() && !stat.isSymbolicLink(), "regular_binary_required");
  check(process.platform === lock.platform && process.arch === lock.architecture, "pinned_runtime_platform_mismatch");
  check(digest(fs.readFileSync(binary)) === lock.binary_sha256, "pinned_binary_hash_mismatch");
  const r = spawnSync(binary, ["--version"], { encoding: "utf8", env: { PATH: process.env.PATH } });
  check(
    !r.error && r.status === 0 && r.stdout.trim() === `pocketbase version ${lock.version}`,
    "pinned_binary_version_mismatch",
  );
}
export function assertStopped(c) {
  validateConfig(c);
  const job = spawnSync("/bin/launchctl", ["print", `gui/${c.uid}/${c.label}`], { encoding: "utf8" });
  check(
    !job.error && job.status !== 0 && /Could not find service/.test(job.stderr),
    "unload_exact_launchagent_before_backup",
  );
  const opened = spawnSync("/usr/sbin/lsof", ["-t", "+D", c.data], { encoding: "utf8" });
  check(
    !opened.error && opened.status === 1 && !opened.stdout.trim() && !opened.stderr.trim(),
    "database_open_or_check_failed",
  );
}
function requireRecoveryState(settings) {
  check(settings.workflow_state?.storage?.backend === "pocketbase", "pocketbase_storage_required");
  check(
    fs.lstatSync(settings.workflow_state.runs).isDirectory() &&
      fs.lstatSync(settings.workflow_state.accepted_baseline).isFile(),
    "backed_up_recovery_state_required",
  );
}
export function backupStopped(c, destination) {
  validateConfig(c);
  verifyBinary(c.binary);
  privateDirectory(c.data);
  assertStopped(c);
  const settings = fs.readFileSync(c.settings);
  const policy = JSON.parse(settings);
  restoredSettings(policy, c, destination);
  requireRecoveryState(policy);
  const sources = [
    ["data", c.data],
    ["hooks", c.hooks],
    ["migrations", c.migrations],
    ["public", c.public],
    ["skill", c.skill_directory],
    ...c.additional_state.map((r) => ["state-" + r.name, r.path]),
  ];
  for (const [, source] of sources) {
    assertSeparatePaths(source, destination);
    inventory(source);
  }
  const before = sources.map(([name, source]) => ({ name, source, files: inventory(source) }));
  newDirectory(destination);
  for (const [name, source] of sources) copyTree(source, path.join(destination, name));
  writeNew(path.join(destination, "pocketbase"), fs.readFileSync(c.binary), 0o700);
  writeNew(path.join(destination, "workflow-settings.json"), settings, 0o600);
  writeNew(path.join(destination, "provision.local.json"), fs.readFileSync(c.provision), 0o600);
  writeNew(path.join(destination, "launchagent.plist"), fs.readFileSync(c.plist), 0o600);
  writeNew(path.join(destination, "deployment.json"), JSON.stringify(c, null, 2) + "\n", 0o600);
  assertStopped(c);
  assert.deepEqual(
    sources.map(([name, source]) => ({ name, source, files: inventory(source) })),
    before,
    "source_changed_during_backup",
  );
  const manifest = {
    schema_version: 1,
    created_at: new Date().toISOString(),
    runtime: lock,
    files: inventory(destination),
    sources: before.map(({ name, source }) => ({ name, source })),
    scope:
      "Stopped PocketBase database, deployed code, binary, private settings, installed coordinator and explicitly listed additional state. ReadCube attachment bytes are not included.",
  };
  writeNew(path.join(destination, "backup-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", 0o600);
  verifyBackup(destination);
  return { status: "verified", files: manifest.files.length, directory: destination };
}
export function verifyBackup(directory) {
  privateDirectory(directory);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, "backup-manifest.json"), "utf8"));
  check(manifest.schema_version === 1 && Array.isArray(manifest.files), "invalid_backup_manifest");
  assert.deepEqual(
    inventory(directory).filter((r) => r.path !== "backup-manifest.json"),
    manifest.files,
    "backup_hash_or_scope_mismatch",
  );
  check(manifest.runtime.binary_sha256 === lock.binary_sha256, "backup_runtime_mismatch");
  verifyBinary(path.join(directory, "pocketbase"));
  const config = validateConfig(JSON.parse(fs.readFileSync(path.join(directory, "deployment.json"))));
  const settings = JSON.parse(fs.readFileSync(path.join(directory, "workflow-settings.json")));
  requireRecoveryState(restoredSettings(settings, config, directory));
  return manifest;
}
export function restoreCopy(backup, destination, port, label) {
  const verified = verifyBackup(backup),
    original = validateConfig(JSON.parse(fs.readFileSync(path.join(backup, "deployment.json"), "utf8")));
  assertSeparatePaths(destination, backup);
  const settings = restoredSettings(
    JSON.parse(fs.readFileSync(path.join(backup, "workflow-settings.json"), "utf8")),
    original,
    destination,
  );
  const c = {
    ...original,
    binary: path.join(destination, "pocketbase"),
    data: path.join(destination, "data"),
    hooks: path.join(destination, "hooks"),
    migrations: path.join(destination, "migrations"),
    public: path.join(destination, "public"),
    logs: path.join(destination, "logs"),
    working_directory: destination,
    plist: path.join(destination, "launchagent.plist"),
    settings: path.join(destination, "workflow-settings.json"),
    skill_directory: path.join(destination, "skill"),
    provision: path.join(destination, "provision.local.json"),
    port,
    label,
    origins: [`http://127.0.0.1:${port}`, `http://localhost:${port}`],
    additional_state: original.additional_state.map((r) => ({
      name: r.name,
      path: path.join(destination, "state-" + r.name),
    })),
  };
  validateConfig(c);
  newDirectory(destination);
  for (const { name } of verified.sources) copyTree(path.join(backup, name), path.join(destination, name));
  writeNew(c.binary, fs.readFileSync(path.join(backup, "pocketbase")), 0o700);
  settings.workflow_state.storage.base_url = `http://127.0.0.1:${port}`;
  writeNew(c.settings, JSON.stringify(settings, null, 2) + "\n", 0o600);
  const installedSettings = path.join(c.skill_directory, "workflow-settings.json");
  if (fs.existsSync(installedSettings))
    fs.renameSync(installedSettings, path.join(c.skill_directory, "workflow-settings.original.json"));
  writeNew(installedSettings, JSON.stringify(settings, null, 2) + "\n", 0o600);
  const provision = JSON.parse(fs.readFileSync(path.join(backup, "provision.local.json"), "utf8"));
  provision.base_url = `http://127.0.0.1:${port}`;
  provision.tailnet_url = null;
  writeNew(c.provision, JSON.stringify(provision, null, 2) + "\n", 0o600);
  newDirectory(c.logs);
  writeNew(c.plist, plist(c), 0o600);
  writeNew(path.join(destination, "deployment.json"), JSON.stringify(c, null, 2) + "\n", 0o600);
  verifyBackup(backup);
  return {
    status: "restored-stopped-copy",
    config: path.join(destination, "deployment.json"),
    command: serviceArgs(c),
    note: "Not started, registered, exposed remotely, or selected by the installed workflow. Set SCOUT_WORKFLOW_SETTINGS to the restored settings for a read-only verification.",
  };
}
export function initializeCopy(binary, manifest, destination, port, label) {
  verifyBinary(binary);
  if (manifest !== null) {
    absolute(manifest);
    const m = JSON.parse(fs.readFileSync(manifest, "utf8"));
    check(
      m.schema_version === 1 &&
        m.profile &&
        Array.isArray(m.evidence) &&
        Array.isArray(m.intake_events) &&
        Array.isArray(m.download_events),
      "explicit_import_manifest_required",
    );
  }
  check(
    Number.isInteger(port) &&
      port >= 1024 &&
      port <= 65535 &&
      typeof label === "string" &&
      /^[a-zA-Z][a-zA-Z0-9.-]+$/.test(label),
    "explicit_port_and_label_required",
  );
  newDirectory(destination);
  const c = {
    schema_version: 1,
    binary: path.join(destination, "pocketbase"),
    data: path.join(destination, "data"),
    hooks: path.join(destination, "hooks"),
    migrations: path.join(destination, "migrations"),
    public: path.join(destination, "public"),
    logs: path.join(destination, "logs"),
    working_directory: destination,
    plist: path.join(destination, "launchagent.plist"),
    settings:
      manifest === null
        ? path.join(destination, "discovery-intake", "workflow-settings.json")
        : path.join(destination, "workflow-settings.json"),
    skill_directory: path.join(destination, manifest === null ? "discovery-intake" : "skill"),
    provision: path.join(destination, "provision.local.json"),
    uid: process.getuid(),
    port,
    label,
    origins: [`http://127.0.0.1:${port}`, `http://localhost:${port}`],
    additional_state: [],
  };
  validateConfig(c);
  writeNew(c.binary, fs.readFileSync(binary), 0o700);
  copyTree(path.join(pilot, "pb_hooks"), c.hooks);
  for (const directory of [c.data, c.migrations, c.public, c.logs]) newDirectory(directory);
  for (const name of [
    "1700000000_create_pilot_collections.js",
    manifest === null ? "1700000003_empty_profile.js" : "1700000001_import_manifest.js",
    "1700000005_create_workflow_access.js",
  ])
    writeNew(path.join(c.migrations, name), fs.readFileSync(path.join(pilot, "pb_migrations", name)), 0o600);
  const result = spawnSync(
    c.binary,
    ["migrate", "up", `--dir=${c.data}`, `--migrationsDir=${c.migrations}`, `--hooksDir=${c.hooks}`, "--automigrate=0"],
    {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        ...(manifest === null
          ? { SCOUT_PROFILE_PATH: path.join(destination, "interest-profile.json") }
          : { READCUBE_PILOT_MANIFEST: manifest }),
      },
    },
  );
  check(!result.error && result.status === 0, "fresh_initialization_failed_inputs_retained");
  writeNew(c.plist, plist(c), 0o600);
  writeNew(path.join(destination, "deployment.json"), JSON.stringify(c, null, 2) + "\n", 0o600);
  return {
    status: "initialized-stopped-copy",
    config: path.join(destination, "deployment.json"),
    note: "No accounts, workflow settings or installed skill created. Provision explicitly before use. No exporter migration is installed in startup migrations.",
  };
}
function main() {
  const [command, ...args] = process.argv.slice(2);
  let result;
  if (command === "verify-binary" && args.length === 1) {
    verifyBinary(args[0]);
    result = { status: "verified", runtime: lock.version };
  } else if (command === "backup-stopped" && args.length === 2)
    result = backupStopped(JSON.parse(fs.readFileSync(absolute(args[0]), "utf8")), absolute(args[1]));
  else if (command === "verify-backup" && args.length === 1) {
    const m = verifyBackup(absolute(args[0]));
    result = { status: "verified", files: m.files.length };
  } else if (command === "restore-copy" && args.length === 4)
    result = restoreCopy(absolute(args[0]), absolute(args[1]), Number(args[2]), args[3]);
  else if (command === "init-empty" && args.length === 4)
    result = initializeCopy(absolute(args[0]), null, absolute(args[1]), Number(args[2]), args[3]);
  else if (command === "init-copy" && args.length === 5)
    result = initializeCopy(absolute(args[0]), absolute(args[1]), absolute(args[2]), Number(args[3]), args[4]);
  else if (command === "render-plist" && args.length === 2) {
    const c = validateConfig(JSON.parse(fs.readFileSync(absolute(args[0]), "utf8")));
    writeNew(absolute(args[1]), plist(c), 0o600);
    result = { status: "rendered-not-loaded" };
  } else
    throw new Error("usage_verify-binary_backup-stopped_verify-backup_restore-copy_init-empty_init-copy_render-plist");
  console.log(JSON.stringify(result));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(
      error instanceof Error && /^[a-zA-Z0-9_-]+$/.test(error.message)
        ? error.message
        : "deployment_operation_failed; private inputs retained",
    );
    process.exitCode = 1;
  }
}
