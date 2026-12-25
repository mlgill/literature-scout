import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schemaMigration = path.join(projectRoot, "pb_migrations", "1700000000_create_pilot_collections.js");
const importMigration = path.join(projectRoot, "pb_migrations", "1700000001_import_manifest.js");
const exportMigration = path.join(projectRoot, "pb_migrations", "1700000002_export_snapshot.js");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sha256Text = (text) => sha256(Buffer.from(text, "utf8"));

function requireAbsolute(value, label) {
  if (typeof value !== "string" || !path.isAbsolute(value)) throw new Error(`${label}_must_be_absolute`);
  return value;
}

function ensurePrivateDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
}

function writeNew(filePath, content) {
  ensurePrivateDirectory(path.dirname(filePath));
  const fd = fs.openSync(filePath, "wx", 0o600);
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function readText(filePath) {
  const bytes = fs.readFileSync(filePath);
  const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!Buffer.from(content, "utf8").equals(bytes)) throw new Error("non_roundtripping_utf8_source");
  return { bytes, content };
}

function makeEvidence(root, name, value) {
  const filePath = path.join(root, "source-evidence", `${name}.json`);
  const content = `${JSON.stringify(value, null, 2)}\n`;
  writeNew(filePath, content);
  return { path: filePath, content, sha256: sha256Text(content), byte_length: Buffer.byteLength(content, "utf8") };
}

function makePayload(root, directory, name, value) {
  const filePath = path.join(root, directory, `${name}.json`);
  const content = `${JSON.stringify(value, null, 2)}\n`;
  writeNew(filePath, content);
  return { path: filePath, content, sha256: sha256Text(content) };
}

function makeFixture(root) {
  const profileValue = {
    schema_version: 1,
    updated_on: "2026-10-04",
    scope: ["synthetic-scope-a", "synthetic-scope-b"],
    feedback: [
      {
        doi: "10.5555/pilot-state",
        title: "Synthetic explicit preference",
        verdict: "interesting",
        basis: "explicit synthetic test input",
      },
      {
        doi: "10.5555/pilot-state-2",
        title: "Synthetic unassessed preference",
        verdict: "maybe",
        basis: "explicit synthetic test input",
      },
    ],
    themes: [
      { id: "synthetic-theme-1", basis: "inferred", description: "Synthetic theme only", terms: ["fixture term"] },
    ],
    screening_rules: ["synthetic screening rule"],
  };
  const profile = makePayload(root, "source-profile", "interest-profile", profileValue);

  const evidence = [];
  const evidenceFor = (name, value) => {
    const item = makeEvidence(root, name, value);
    evidence.push(item);
    return item;
  };
  const key = "doi:10.48550/arxiv.2601.12345";
  const unknownEvidence = evidenceFor("unknown-checkpoint", { checkpoint: "before-dispatch", scope: "synthetic" });
  const pendingEvidence = evidenceFor("pending-checkpoint", { checkpoint: "partial-outcome", scope: "synthetic" });
  const savedEvidence = evidenceFor("saved-readback", {
    id: "synthetic-record-1",
    collection_id: "synthetic-library-1",
    deleted: false,
    list_ids: ["synthetic-intake-list"],
    ext_ids: { arxiv: "2601.12345" },
    title: "Synthetic paper for isolated tests",
    files: [],
  });
  const verifiedDownloadEvidence = evidenceFor("verified-download", { file: "synthetic.pdf", check: "verified" });
  const blockedDownloadEvidence = evidenceFor("blocked-download", {
    file: "synthetic-supplement.bin",
    check: "blocked",
  });

  const commonEvent = {
    schema_version: 1,
    run_id: "synthetic-run-1",
    title: "Synthetic paper for isolated tests",
    keys: [key],
    resolves: [],
    pending_files: [],
  };
  const unknown = makePayload(root, "source-events", "unknown-1", {
    ...commonEvent,
    event_id: "unknown-1",
    status: "outcome_unknown",
    evidence_path: unknownEvidence.path,
    evidence_sha256: unknownEvidence.sha256,
  });
  const pending = makePayload(root, "source-events", "pending-1", {
    ...commonEvent,
    event_id: "pending-1",
    status: "pending",
    pending_files: [{ name: "synthetic-paper.pdf", reason: "offline fixture" }],
    evidence_path: pendingEvidence.path,
    evidence_sha256: pendingEvidence.sha256,
  });
  const saved = makePayload(root, "source-events", "saved-1", {
    ...commonEvent,
    event_id: "saved-1",
    status: "saved",
    resolves: ["unknown-1", "pending-1"],
    record_id: "synthetic-record-1",
    library_id: "synthetic-library-1",
    intake_list_id: "synthetic-intake-list",
    file_coverage: "synthetic attached-file coverage",
    observed_at: "2026-10-04T12:00:00.000Z",
    evidence_path: savedEvidence.path,
    evidence_sha256: savedEvidence.sha256,
  });
  const intakeEvents = [unknown, pending, saved].map((row) => {
    const value = JSON.parse(row.content);
    return { ...row, event_id: value.event_id, run_id: value.run_id, status: value.status };
  });

  const verifiedDownload = makePayload(root, "source-downloads", "download-verified", {
    schema_version: 1,
    event_id: "download-verified",
    observed_at: "2026-10-04T12:01:00.000Z",
    origin: "https://example.test",
    role: "primary",
    method: "direct",
    outcome: "verified",
    reason: "verified_file",
    evidence_path: verifiedDownloadEvidence.path,
    evidence_sha256: verifiedDownloadEvidence.sha256,
  });
  const blockedDownload = makePayload(root, "source-downloads", "download-blocked", {
    schema_version: 1,
    event_id: "download-blocked",
    observed_at: "2026-10-04T12:02:00.000Z",
    origin: "https://example.test",
    role: "supplement",
    method: "playwright-headless",
    outcome: "blocked",
    reason: "manual_required",
    evidence_path: blockedDownloadEvidence.path,
    evidence_sha256: blockedDownloadEvidence.sha256,
  });
  const downloadEvents = [verifiedDownload, blockedDownload].map((row) => {
    const value = JSON.parse(row.content);
    return { ...row, event_id: value.event_id, outcome: value.outcome, role: value.role, method: value.method };
  });

  return {
    schema_version: 1,
    profile,
    evidence,
    intake_events: intakeEvents,
    download_events: downloadEvents,
  };
}

function copyMigration(source, destination, name) {
  const content = fs.readFileSync(source);
  writeNew(path.join(destination, name), content);
}

function migrationDirectory(root, name, migrations) {
  const directory = path.join(root, name);
  ensurePrivateDirectory(directory);
  for (const [source, targetName] of migrations) copyMigration(source, directory, targetName);
  return directory;
}

function runMigration(binary, dataDir, migrationsDir, extraEnvironment = {}, input) {
  const args = [
    "migrate",
    "up",
    `--dir=${dataDir}`,
    `--migrationsDir=${migrationsDir}`,
    `--hooksDir=${path.join(projectRoot, "pb_hooks")}`,
    "--automigrate=0",
  ];
  return spawnSync(binary, args, {
    cwd: projectRoot,
    encoding: "utf8",
    input,
    env: { PATH: process.env.PATH, ...extraEnvironment },
  });
}

function applyMigrations(binary, dataDir, migrationsDir, extraEnvironment = {}, input) {
  const result = runMigration(binary, dataDir, migrationsDir, extraEnvironment, input);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
    throw new Error(`pocketbase_migration_failed:${details}`);
  }
  return result.stdout;
}

function expectMigrationFailure(binary, dataDir, migrationsDir, code, extraEnvironment = {}) {
  const result = runMigration(binary, dataDir, migrationsDir, extraEnvironment);
  if (result.error) throw result.error;
  assert.notEqual(result.status, 0, "expected migration to fail closed");
  const details = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  assert.ok(details.includes(code), `expected failure code ${code}`);
}

function newDataDirectory(root, name) {
  const directory = path.join(root, name);
  ensurePrivateDirectory(directory);
  return directory;
}

function mutateDownloadManifest(manifest) {
  const copy = structuredClone(manifest);
  const row = copy.download_events[0];
  const value = JSON.parse(row.content);
  value.observed_at = "2026-10-04T12:03:00.000Z";
  row.content = `${JSON.stringify(value, null, 2)}\n`;
  row.sha256 = sha256Text(row.content);
  return copy;
}

function tamperEvidenceManifest(manifest) {
  const copy = structuredClone(manifest);
  copy.evidence[0].content = `${copy.evidence[0].content} `;
  copy.evidence[0].byte_length += 1;
  return copy;
}

function evidenceByteLengthMismatchManifest(manifest) {
  const copy = structuredClone(manifest);
  copy.evidence[0].byte_length += 1;
  return copy;
}

function wrongSavedEvidenceIdentityManifest(manifest) {
  const copy = structuredClone(manifest);
  const savedRow = copy.intake_events.find((row) => row.status === "saved");
  const savedEvent = JSON.parse(savedRow.content);
  const evidenceItem = copy.evidence.find((item) => item.sha256 === savedEvent.evidence_sha256);
  const evidence = JSON.parse(evidenceItem.content);
  evidence.ext_ids = { doi: "10.5555/unrelated.bound", arxiv: "2602.99999" };
  evidenceItem.content = `${JSON.stringify(evidence, null, 2)}\n`;
  evidenceItem.sha256 = sha256Text(evidenceItem.content);
  evidenceItem.byte_length = Buffer.byteLength(evidenceItem.content, "utf8");
  savedEvent.evidence_sha256 = evidenceItem.sha256;
  savedRow.content = `${JSON.stringify(savedEvent, null, 2)}\n`;
  savedRow.sha256 = sha256Text(savedRow.content);
  return copy;
}

function orphanResolutionManifest(manifest) {
  const copy = structuredClone(manifest);
  copy.intake_events = copy.intake_events.filter((row) => row.event_id !== "unknown-1");
  return copy;
}

function extractedFieldMismatchManifest(manifest) {
  const copy = structuredClone(manifest);
  copy.intake_events[0].status = "pending";
  return copy;
}

let manifestWriteIndex = 0;
function writeManifest(directory, manifest) {
  manifestWriteIndex += 1;
  const filePath = path.join(directory, `import-manifest-${manifestWriteIndex}.json`);
  writeNew(filePath, `${JSON.stringify(manifest, null, 2)}\n`);
  return filePath;
}

function compareExport(directory, manifest) {
  const profileFile = path.join(directory, "profile.json");
  assert.deepEqual(fs.readFileSync(profileFile), Buffer.from(manifest.profile.content, "utf8"));

  const summary = JSON.parse(fs.readFileSync(path.join(directory, "export-manifest.json"), "utf8"));
  assert.deepEqual(summary.counts, {
    explicit_feedback: JSON.parse(manifest.profile.content).feedback.length,
    inferred_themes: JSON.parse(manifest.profile.content).themes.length,
    evidence: manifest.evidence.length,
    intake_events: manifest.intake_events.length,
    download_events: manifest.download_events.length,
  });
  assert.deepEqual(summary.intake_status_counts, { outcome_unknown: 1, pending: 1, saved: 1 });
  assert.equal(summary.resolved_uncertain_count, 2);
  assert.equal(summary.unresolved_uncertain_count, 0);

  for (const row of manifest.intake_events) {
    assert.deepEqual(
      fs.readFileSync(path.join(directory, "intake_events", `${row.event_id}.json`)),
      Buffer.from(row.content, "utf8"),
    );
  }
  for (const row of manifest.download_events) {
    assert.deepEqual(
      fs.readFileSync(path.join(directory, "download_events", `${row.event_id}.json`)),
      Buffer.from(row.content, "utf8"),
    );
  }
  for (const item of manifest.evidence) {
    const exported = fs.readFileSync(path.join(directory, "evidence", `${item.sha256}.blob`));
    assert.deepEqual(exported, Buffer.from(item.content, "utf8"));
    assert.equal(sha256(exported), item.sha256);
  }
  for (let i = 0; i < JSON.parse(manifest.profile.content).feedback.length; i += 1) {
    const exported = fs.readFileSync(
      path.join(directory, "profile_feedback", `${String(i).padStart(4, "0")}.json`),
      "utf8",
    );
    assert.deepEqual(JSON.parse(exported), JSON.parse(manifest.profile.content).feedback[i]);
  }
  for (let i = 0; i < JSON.parse(manifest.profile.content).themes.length; i += 1) {
    const exported = fs.readFileSync(
      path.join(directory, "inferred_themes", `${String(i).padStart(4, "0")}.json`),
      "utf8",
    );
    assert.deepEqual(JSON.parse(exported), JSON.parse(manifest.profile.content).themes[i]);
  }
}

function assertEmptyMigrationSource() {
  return `migrate((app) => {
    for (const name of ["profile_snapshots", "profile_feedback", "inferred_themes", "evidence_blobs", "intake_events", "download_events"]) {
      if (app.countRecords(name) !== 0) throw new Error("failed_import_wrote_partial_records");
      const collection = app.findCollectionByNameOrId(name);
      if (collection.listRule !== null || collection.viewRule !== null || collection.createRule !== null || collection.updateRule !== null || collection.deleteRule !== null) throw new Error("collection_api_rules_not_locked");
    }
  });\n`;
}

function createBaseMigrationDirectory(root, name) {
  return migrationDirectory(root, name, [[schemaMigration, "1700000000_create_pilot_collections.js"]]);
}

function startGatedMigration(binary, dataDir, migrationsDir, extraEnvironment = {}) {
  const args = [
    "migrate",
    "up",
    `--dir=${dataDir}`,
    `--migrationsDir=${migrationsDir}`,
    `--hooksDir=${path.join(projectRoot, "pb_hooks")}`,
    "--automigrate=0",
  ];
  const spec = JSON.stringify({
    binary,
    args,
    cwd: projectRoot,
    env: { PATH: process.env.PATH, ...extraEnvironment },
  });
  const wrapper = `
    const { spawn } = require("node:child_process");
    const spec = JSON.parse(process.env.PB_PILOT_MIGRATION_SPEC);
    process.stdin.once("data", () => {
      const child = spawn(spec.binary, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.pipe(process.stdout);
      child.stderr.pipe(process.stderr);
      child.on("error", () => process.exit(127));
      child.on("close", (code) => process.exit(code ?? 1));
    });
  `;
  const child = spawn(process.execPath, ["-e", wrapper], {
    cwd: projectRoot,
    env: { PATH: process.env.PATH, PB_PILOT_MIGRATION_SPEC: spec },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });
  const spawned = new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  const completed = new Promise((resolve) => {
    child.once("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  return {
    child,
    spawned,
    completed,
    release() {
      child.stdin.end("go");
    },
  };
}

async function runConcurrentMigrations(binary, dataDir, migrationsDir, extraEnvironment = {}) {
  const workers = [
    startGatedMigration(binary, dataDir, migrationsDir, extraEnvironment),
    startGatedMigration(binary, dataDir, migrationsDir, extraEnvironment),
  ];
  try {
    await Promise.all(workers.map((worker) => worker.spawned));
    for (const worker of workers) worker.release();
    return await Promise.all(workers.map((worker) => worker.completed));
  } finally {
    for (const worker of workers) {
      if (worker.child.exitCode === null && worker.child.signalCode === null) worker.child.kill("SIGTERM");
    }
  }
}

async function testInterruptedMigration(binary, root, manifest, env) {
  const dataDir = newDataDirectory(root, "interrupted-migration-data");
  const initialMigrations = migrationDirectory(root, "interrupted-migration-initial", [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [importMigration, "1700000001_import_manifest.js"],
  ]);
  applyMigrations(binary, dataDir, initialMigrations, env);

  const barrierDir = newDataDirectory(root, "interrupted-migration-barrier");
  const markerPath = path.join(barrierDir, "migration-entered.json");
  const crashMigrationPath = path.join(root, "interrupt-before-commit.js");
  const crashMigration = `migrate((app) => {
    const record = new Record(app.findCollectionByNameOrId("profile_feedback"));
    record.set("profile_sha256", ${JSON.stringify(manifest.profile.sha256)});
    record.set("ordinal", 99);
    record.set("canonical_json", JSON.stringify({ fixture: "uncommitted-row" }));
    app.save(record);
    $os.writeFile(${JSON.stringify(markerPath)}, "ready", 0o600);
    $os.readFile("/dev/stdin");
  });\n`;
  writeNew(crashMigrationPath, crashMigration);
  const crashMigrations = migrationDirectory(root, "interrupted-migration-crash", [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [importMigration, "1700000001_import_manifest.js"],
    [crashMigrationPath, "1700000003_interrupt_before_commit.js"],
  ]);
  const args = [
    "migrate",
    "up",
    `--dir=${dataDir}`,
    `--migrationsDir=${crashMigrations}`,
    `--hooksDir=${path.join(projectRoot, "pb_hooks")}`,
    "--automigrate=0",
  ];
  let resolveMarker;
  let rejectMarker;
  let markerDone = false;
  const markerReached = new Promise((resolve, reject) => {
    resolveMarker = resolve;
    rejectMarker = reject;
  });
  const finishMarker = () => {
    if (markerDone || !fs.existsSync(markerPath)) return;
    markerDone = true;
    watcher.close();
    resolveMarker();
  };
  const watcher = fs.watch(barrierDir, (_eventType, filename) => {
    if (filename === null || String(filename) === path.basename(markerPath)) finishMarker();
  });
  // Watch first, then inspect the marker to close the create-before-watch race.
  finishMarker();
  const child = spawn(binary, args, {
    cwd: projectRoot,
    env: { PATH: process.env.PATH, ...env },
    stdio: ["pipe", "ignore", "pipe"],
  });
  child.stderr.resume();
  const closed = new Promise((resolve) => child.once("close", (code, signal) => resolve({ code, signal })));
  closed.then(({ code, signal }) => {
    if (markerDone) return;
    markerDone = true;
    watcher.close();
    rejectMarker(new Error(`fixture_migration_exited_before_barrier:${code}:${signal}`));
  });
  let termination;
  try {
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
    await markerReached;
    assert.equal(fs.readFileSync(markerPath, "utf8"), "ready");
    assert.equal(
      child.kill("SIGKILL"),
      true,
      "the dedicated synthetic migration process must be running at the barrier",
    );
    termination = await closed;
  } finally {
    watcher.close();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  }
  assert.equal(termination.signal, "SIGKILL");

  const assertSource = `migrate((app) => {
    if (app.countRecords("profile_feedback") !== 2) throw new Error("interrupted_migration_partial_write_survived");
    if (app.countRecords("profile_snapshots") !== 1) throw new Error("interrupted_migration_changed_profile_count");
  });\n`;
  const assertPath = path.join(root, "assert-after-interruption.js");
  writeNew(assertPath, assertSource);
  const recoveryMigrations = migrationDirectory(root, "interrupted-migration-recovery", [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [importMigration, "1700000001_import_manifest.js"],
    [exportMigration, "1700000002_export_snapshot.js"],
    [assertPath, "1700000004_assert_after_interruption.js"],
  ]);
  const exportDir = path.join(root, "interrupted-migration-export");
  applyMigrations(binary, dataDir, recoveryMigrations, { READCUBE_PILOT_EXPORT_DIR: exportDir });
  compareExport(exportDir, manifest);
}

async function testConcurrentReplayAndConflict(binary, root, fixtureRoot, manifest, env) {
  const replayDb = newDataDirectory(root, "concurrent-replay-data");
  const replayBase = migrationDirectory(root, "concurrent-replay-base", [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [importMigration, "1700000001_import_manifest.js"],
  ]);
  applyMigrations(binary, replayDb, replayBase, env);
  const replayMigrations = migrationDirectory(root, "concurrent-replay", [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [importMigration, "1700000001_import_manifest.js"],
    [importMigration, "1700000003_concurrent_same_payload_replay.js"],
  ]);
  const replayResults = await runConcurrentMigrations(binary, replayDb, replayMigrations, env);
  const retryableLock = /database (?:table )?is locked|SQLITE_BUSY/i;
  for (const result of replayResults) {
    if (result.signal) throw new Error("concurrent_replay_worker_signaled");
    if (result.code !== 0)
      assert.match(
        `${result.stdout}\n${result.stderr}`,
        retryableLock,
        "concurrent replay may only fail from SQLite lock contention",
      );
  }
  applyMigrations(binary, replayDb, replayMigrations, env);
  const replayExportMigrations = migrationDirectory(root, "concurrent-replay-export-migrations", [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [exportMigration, "1700000002_export_snapshot.js"],
  ]);
  const replayExportDir = path.join(root, "concurrent-replay-export");
  applyMigrations(binary, replayDb, replayExportMigrations, { READCUBE_PILOT_EXPORT_DIR: replayExportDir });
  compareExport(replayExportDir, manifest);

  const conflictDb = newDataDirectory(root, "concurrent-conflict-data");
  const conflictBase = migrationDirectory(root, "concurrent-conflict-base", [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [importMigration, "1700000001_import_manifest.js"],
  ]);
  applyMigrations(binary, conflictDb, conflictBase, env);
  const conflictPath = writeManifest(fixtureRoot, mutateDownloadManifest(manifest));
  const conflictEnv = { READCUBE_PILOT_MANIFEST: conflictPath };
  const conflictMigrations = migrationDirectory(root, "concurrent-conflict", [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [importMigration, "1700000001_import_manifest.js"],
    [importMigration, "1700000003_concurrent_changed_payload.js"],
  ]);
  const conflictResults = await runConcurrentMigrations(binary, conflictDb, conflictMigrations, conflictEnv);
  for (const result of conflictResults) {
    if (result.signal) throw new Error("concurrent_conflict_worker_signaled");
    assert.notEqual(result.code, 0, "same-ID changed-payload replay must not succeed");
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /download_immutable_event_conflict|database (?:table )?is locked|SQLITE_BUSY/i,
    );
  }
  expectMigrationFailure(binary, conflictDb, conflictMigrations, "download_immutable_event_conflict", conflictEnv);
  const conflictExportMigrations = migrationDirectory(root, "concurrent-conflict-export-migrations", [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [exportMigration, "1700000002_export_snapshot.js"],
  ]);
  const conflictExportDir = path.join(root, "concurrent-conflict-export");
  applyMigrations(binary, conflictDb, conflictExportMigrations, { READCUBE_PILOT_EXPORT_DIR: conflictExportDir });
  compareExport(conflictExportDir, manifest);
}

function testUnavailableDatabase(binary, root) {
  const blockerPath = path.join(root, "unavailable-db-is-a-file");
  const blockerContent = "synthetic non-directory database target\n";
  writeNew(blockerPath, blockerContent);
  const migrations = createBaseMigrationDirectory(root, "unavailable-db-migrations");
  const result = runMigration(binary, blockerPath, migrations);
  if (result.error) throw result.error;
  assert.notEqual(result.status, 0, "PocketBase must fail closed when its data directory is unavailable");
  assert.equal(fs.readFileSync(blockerPath, "utf8"), blockerContent, "unavailable DB target must remain untouched");
}

async function main() {
  const [mode, pocketbaseArg] = process.argv.slice(2);
  if (mode !== "test-offline" || !pocketbaseArg)
    throw new Error("usage: offline-test.mjs test-offline ABSOLUTE_POCKETBASE_BINARY");
  const binary = requireAbsolute(pocketbaseArg, "pocketbase_binary");
  const version = execFileSync(binary, ["--version"], { encoding: "utf8", maxBuffer: 1024 * 1024 });
  assert.equal(version.trim(), "pocketbase version 0.40.4");

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "readcube-pocketbase-pilot-"));
  fs.chmodSync(tempRoot, 0o700);
  try {
    const fixtureRoot = path.join(tempRoot, "fixture");
    ensurePrivateDirectory(fixtureRoot);
    const manifest = makeFixture(fixtureRoot);
    const manifestPath = writeManifest(fixtureRoot, manifest);
    const env = { READCUBE_PILOT_MANIFEST: manifestPath };

    const mainDb = newDataDirectory(tempRoot, "main-data");
    const mainMigrations = migrationDirectory(tempRoot, "main-migrations", [
      [schemaMigration, "1700000000_create_pilot_collections.js"],
      [importMigration, "1700000001_import_manifest.js"],
    ]);
    // A later manifest may carry only a save and its own readback.
    const batch = (saved) => {
      const intake_events = manifest.intake_events.filter((r) => (r.status === "saved") === saved);
      const hashes = new Set(intake_events.map((r) => JSON.parse(r.content).evidence_sha256));
      return {
        READCUBE_PILOT_MANIFEST: writeManifest(fixtureRoot, {
          ...manifest,
          intake_events,
          download_events: [],
          evidence: manifest.evidence.filter((r) => hashes.has(r.sha256)),
        }),
      };
    };
    applyMigrations(binary, mainDb, mainMigrations, batch(false));
    writeNew(path.join(mainMigrations, "1700000002_resolve.js"), fs.readFileSync(importMigration));
    applyMigrations(binary, mainDb, mainMigrations, batch(true));
    const replayPath = path.join(mainMigrations, "1700000003_replay_import.js");
    writeNew(replayPath, fs.readFileSync(importMigration));
    applyMigrations(binary, mainDb, mainMigrations, env);
    const exportPath = path.join(mainMigrations, "1700000004_export_snapshot.js");
    writeNew(exportPath, fs.readFileSync(exportMigration));
    const exportDir = path.join(tempRoot, "main-export");
    applyMigrations(binary, mainDb, mainMigrations, { READCUBE_PILOT_EXPORT_DIR: exportDir });
    compareExport(exportDir, manifest);

    const conflictDb = newDataDirectory(tempRoot, "conflict-data");
    const conflictBaseMigrations = migrationDirectory(tempRoot, "conflict-base-migrations", [
      [schemaMigration, "1700000000_create_pilot_collections.js"],
      [importMigration, "1700000001_import_manifest.js"],
    ]);
    applyMigrations(binary, conflictDb, conflictBaseMigrations, env);
    const conflictMigrations = migrationDirectory(tempRoot, "conflict-migrations", [
      [schemaMigration, "1700000000_create_pilot_collections.js"],
      [importMigration, "1700000001_import_manifest.js"],
      [importMigration, "1700000003_conflict_reimport.js"],
    ]);
    const conflictManifestPath = writeManifest(fixtureRoot, mutateDownloadManifest(manifest));
    expectMigrationFailure(binary, conflictDb, conflictMigrations, "download_immutable_event_conflict", {
      READCUBE_PILOT_MANIFEST: conflictManifestPath,
    });
    const conflictExportDir = path.join(tempRoot, "conflict-export");
    const conflictExportMigrations = migrationDirectory(tempRoot, "conflict-export-migrations", [
      [schemaMigration, "1700000000_create_pilot_collections.js"],
      [exportMigration, "1700000004_export_snapshot.js"],
    ]);
    applyMigrations(binary, conflictDb, conflictExportMigrations, { READCUBE_PILOT_EXPORT_DIR: conflictExportDir });
    compareExport(conflictExportDir, manifest);

    const negativeCases = [
      ["tampered-evidence", tamperEvidenceManifest(manifest), "evidence_digest_mismatch"],
      ["evidence-byte-length-mismatch", evidenceByteLengthMismatchManifest(manifest), "evidence_byte_length_mismatch"],
      ["orphan-resolution", orphanResolutionManifest(manifest), "orphan_or_unrelated_resolution"],
      ["extracted-field-mismatch", extractedFieldMismatchManifest(manifest), "intake_extracted_fields_mismatch"],
      [
        "wrong-saved-evidence-identity",
        wrongSavedEvidenceIdentityManifest(manifest),
        "saved_evidence_identity_key_mismatch",
      ],
    ];
    for (const [name, badManifest, errorCode] of negativeCases) {
      const dataDir = newDataDirectory(tempRoot, `${name}-data`);
      const migrationsDir = createBaseMigrationDirectory(tempRoot, `${name}-schema-migrations`);
      applyMigrations(binary, dataDir, migrationsDir);
      const badManifestPath = writeManifest(fixtureRoot, badManifest);
      const failingMigrations = migrationDirectory(tempRoot, `${name}-failing-migrations`, [
        [schemaMigration, "1700000000_create_pilot_collections.js"],
        [importMigration, "1700000001_import_manifest.js"],
      ]);
      expectMigrationFailure(binary, dataDir, failingMigrations, errorCode, {
        READCUBE_PILOT_MANIFEST: badManifestPath,
      });
      const emptyMigrationPath = path.join(tempRoot, `${name}-assert-empty.js`);
      writeNew(emptyMigrationPath, assertEmptyMigrationSource());
      const assertEmptyMigrations = migrationDirectory(tempRoot, `${name}-assert-empty-migrations`, [
        [schemaMigration, "1700000000_create_pilot_collections.js"],
        [emptyMigrationPath, "1700000005_assert_empty.js"],
      ]);
      applyMigrations(binary, dataDir, assertEmptyMigrations);
    }

    const exportCollisionCases = ["occupied-directory", "dangling-symlink"];
    for (const name of exportCollisionCases) {
      const dataDir = newDataDirectory(tempRoot, `${name}-data`);
      const importMigrations = migrationDirectory(tempRoot, `${name}-import-migrations`, [
        [schemaMigration, "1700000000_create_pilot_collections.js"],
        [importMigration, "1700000001_import_manifest.js"],
      ]);
      applyMigrations(binary, dataDir, importMigrations, env);
      const exportDir = path.join(tempRoot, `${name}-export`);
      const exportTarget = name === "occupied-directory" ? exportDir : path.join(tempRoot, `${name}-symlink-target`);
      if (name === "occupied-directory") {
        ensurePrivateDirectory(exportDir);
        writeNew(path.join(exportDir, "profile.json"), "preserve-existing-export\n");
      } else {
        fs.symlinkSync(exportTarget, exportDir);
      }
      const exportMigrations = migrationDirectory(tempRoot, `${name}-export-migrations`, [
        [schemaMigration, "1700000000_create_pilot_collections.js"],
        [importMigration, "1700000001_import_manifest.js"],
        [exportMigration, "1700000002_export_snapshot.js"],
      ]);
      const failedExport = runMigration(binary, dataDir, exportMigrations, { READCUBE_PILOT_EXPORT_DIR: exportDir });
      if (failedExport.error) throw failedExport.error;
      assert.notEqual(failedExport.status, 0, `${name}_must_fail_without_overwrite`);
      if (name === "occupied-directory")
        assert.equal(fs.readFileSync(path.join(exportDir, "profile.json"), "utf8"), "preserve-existing-export\n");
      else {
        assert.equal(fs.lstatSync(exportDir).isSymbolicLink(), true);
        assert.equal(fs.existsSync(exportTarget), false);
      }
    }

    await testInterruptedMigration(binary, tempRoot, manifest, env);
    await testConcurrentReplayAndConflict(binary, tempRoot, fixtureRoot, manifest, env);
    testUnavailableDatabase(binary, tempRoot);

    process.stdout.write(
      JSON.stringify({
        result: "pass",
        pocketbase_version: version.trim(),
        checks: [
          "native migration import and export",
          "same-payload replay creates no duplicates",
          "same event ID with changed payload conflicts without partial writes",
          "tampered evidence is rejected before writes",
          "mismatched evidence byte lengths are rejected before writes",
          "orphan resolve edges are rejected before writes",
          "extracted status mismatch is rejected before writes",
          "saved evidence identifiers must overlap the canonical event identity",
          "explicit feedback and inferred themes stay separate",
          "uncertain status history and verified resolve edges survive export",
          "all collection API rules remain null",
          "profile, event, and evidence bytes round-trip exactly",
          "occupied export paths and dangling symlink targets are never overwritten",
          "a process killed after a synthetic write but before migration commit leaves no partial records",
          "two same-payload migration processes dispatched behind a start gate leave a byte-exact export after serial recovery replay",
          "two changed-payload processes dispatched behind a start gate fail safely and leave a byte-exact export",
          "an unavailable database path fails closed without altering the blocking file",
        ],
      }) + "\n",
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  process.stderr.write(`offline_test_failed:${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
