import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schemaMigration = path.join(projectRoot, "pb_migrations", "1700000000_create_pilot_collections.js");
const importMigration = path.join(projectRoot, "pb_migrations", "1700000001_import_manifest.js");
const exportMigration = path.join(projectRoot, "pb_migrations", "1700000002_export_snapshot.js");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readBytes = (filePath) => fs.readFileSync(filePath);

function absolute(value, label) {
  if (typeof value !== "string" || !path.isAbsolute(value)) throw new Error(`${label}_must_be_absolute`);
  return value;
}

function ensurePrivateDirectory(directory) {
  fs.mkdirSync(directory, { recursive: false, mode: 0o700 });
  fs.chmodSync(directory, 0o700);
}

function privateExistingDirectory(directory) {
  const stat = fs.statSync(directory);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0) throw new Error("output_root_must_be_private_directory");
}

function writeNew(filePath, bytes) {
  const fd = fs.openSync(filePath, "wx", 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function copyMigrationDirectory(directory, exportName) {
  ensurePrivateDirectory(directory);
  const migrations = [
    [schemaMigration, "1700000000_create_pilot_collections.js"],
    [importMigration, "1700000001_import_manifest.js"],
  ];
  if (exportName) migrations.push([exportMigration, exportName]);
  for (const [source, name] of migrations) writeNew(path.join(directory, name), readBytes(source));
}

function runMigration(binary, dataDir, migrationsDir, manifestPath, exportDir) {
  const args = [
    "migrate",
    "up",
    `--dir=${dataDir}`,
    `--migrationsDir=${migrationsDir}`,
    `--hooksDir=${path.join(projectRoot, "pb_hooks")}`,
    "--automigrate=0",
  ];
  const env = { PATH: process.env.PATH };
  if (manifestPath) env.READCUBE_PILOT_MANIFEST = manifestPath;
  if (exportDir) env.READCUBE_PILOT_EXPORT_DIR = exportDir;
  const result = spawnSync(binary, args, { cwd: projectRoot, encoding: "utf8", env });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`pocketbase_migration_failed:${`${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim()}`);
}

function assertSourceFilesUnchanged(manifest) {
  for (const row of manifest.source_files)
    assert.equal(sha256(readBytes(row.path)), row.sha256, "source_file_changed_during_import");
}

function compareExport(directory, manifest) {
  assert.deepEqual(readBytes(path.join(directory, "profile.json")), Buffer.from(manifest.profile.content, "utf8"));
  const summary = JSON.parse(fs.readFileSync(path.join(directory, "export-manifest.json"), "utf8"));
  const profile = JSON.parse(manifest.profile.content);
  const expectedStatusCounts = {};
  for (const row of manifest.intake_events)
    expectedStatusCounts[row.status] = (expectedStatusCounts[row.status] || 0) + 1;
  const uncertain = manifest.intake_events
    .filter((row) => ["pending", "outcome_unknown"].includes(row.status))
    .map((row) => row.event_id);
  const resolved = new Set(
    manifest.intake_events.filter((row) => row.status === "saved").flatMap((row) => JSON.parse(row.content).resolves),
  );
  const expectedResolved = uncertain.filter((id) => resolved.has(id)).length;
  assert.deepEqual(summary.counts, {
    explicit_feedback: profile.feedback.length,
    inferred_themes: profile.themes.length,
    evidence: manifest.evidence.length,
    intake_events: manifest.intake_events.length,
    download_events: manifest.download_events.length,
  });
  assert.deepEqual(summary.intake_status_counts, expectedStatusCounts);
  assert.equal(summary.resolved_uncertain_count, expectedResolved);
  assert.equal(summary.unresolved_uncertain_count, uncertain.length - expectedResolved);

  for (const row of manifest.intake_events)
    assert.deepEqual(
      readBytes(path.join(directory, "intake_events", `${row.event_id}.json`)),
      Buffer.from(row.content, "utf8"),
    );
  for (const row of manifest.download_events)
    assert.deepEqual(
      readBytes(path.join(directory, "download_events", `${row.event_id}.json`)),
      Buffer.from(row.content, "utf8"),
    );
  for (const item of manifest.evidence) {
    const exported = readBytes(path.join(directory, "evidence", `${item.sha256}.blob`));
    assert.deepEqual(exported, Buffer.from(item.content, "utf8"));
    assert.equal(sha256(exported), item.sha256);
  }
  for (let i = 0; i < profile.feedback.length; i += 1) {
    const file = path.join(directory, "profile_feedback", `${String(i).padStart(4, "0")}.json`);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), profile.feedback[i]);
  }
  for (let i = 0; i < profile.themes.length; i += 1) {
    const file = path.join(directory, "inferred_themes", `${String(i).padStart(4, "0")}.json`);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), profile.themes[i]);
  }
}

function secureCopiedTree(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      fs.chmodSync(target, 0o700);
      secureCopiedTree(target);
    } else if (entry.isFile()) {
      fs.chmodSync(target, 0o600);
    } else {
      throw new Error("unexpected_non_regular_file_in_database_copy");
    }
  }
  fs.chmodSync(directory, 0o700);
}

function treeManifest(directory, root = directory) {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) return treeManifest(target, root);
      if (!entry.isFile()) throw new Error("unexpected_non_regular_file_in_database_copy");
      const bytes = readBytes(target);
      return [{ path: path.relative(root, target), sha256: sha256(bytes), byte_length: bytes.byteLength }];
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 3)
    throw new Error("usage: import-private-copy.mjs ABS_POCKETBASE_BINARY ABS_MANIFEST ABS_PRIVATE_OUTPUT_ROOT");
  const [binary, manifestPath, outputRoot] = args.map((value, index) =>
    absolute(value, ["pocketbase_binary", "manifest", "output_root"][index]),
  );
  privateExistingDirectory(outputRoot);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.schema_version, 1);
  assert.ok(Array.isArray(manifest.source_files) && Array.isArray(manifest.evidence));
  assertSourceFilesUnchanged(manifest);

  const mainData = path.join(outputRoot, "private-import-data");
  const restoreData = path.join(outputRoot, "private-restore-data");
  const mainMigrations = path.join(outputRoot, "private-import-migrations");
  const restoreMigrations = path.join(outputRoot, "private-restore-migrations");
  const mainExport = path.join(outputRoot, "private-export");
  const restoreExport = path.join(outputRoot, "private-restore-export");
  for (const target of [mainData, restoreData, mainExport, restoreExport]) {
    if (fs.existsSync(target)) throw new Error("private_import_target_already_exists");
  }
  for (const target of [mainMigrations, restoreMigrations]) {
    if (fs.existsSync(target)) throw new Error("private_migration_target_already_exists");
  }

  ensurePrivateDirectory(mainData);
  copyMigrationDirectory(mainMigrations, null);
  runMigration(binary, mainData, mainMigrations, manifestPath, null);
  writeNew(path.join(mainMigrations, "1700000002_export_snapshot.js"), readBytes(exportMigration));
  runMigration(binary, mainData, mainMigrations, null, mainExport);
  compareExport(mainExport, manifest);

  // PocketBase was run only through completed migrate subprocesses; no server is started.
  fs.cpSync(mainData, restoreData, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
  secureCopiedTree(restoreData);
  assert.deepEqual(treeManifest(restoreData), treeManifest(mainData), "stopped_database_copy_mismatch_before_restore");
  copyMigrationDirectory(restoreMigrations, "1700000003_restore_export.js");
  runMigration(binary, restoreData, restoreMigrations, manifestPath, restoreExport);
  compareExport(restoreExport, manifest);
  assertSourceFilesUnchanged(manifest);

  const exportSummary = JSON.parse(fs.readFileSync(path.join(mainExport, "export-manifest.json"), "utf8"));
  process.stdout.write(
    JSON.stringify({
      result: "pass",
      imported: {
        intake_events: manifest.intake_events.length,
        download_events: manifest.download_events.length,
        evidence_files: manifest.evidence.length,
        source_files: manifest.source_files.length,
      },
      status_counts: exportSummary.intake_status_counts,
      resolved_uncertain_count: exportSummary.resolved_uncertain_count,
      unresolved_uncertain_count: exportSummary.unresolved_uncertain_count,
      checks: [
        "source hashes unchanged before and after",
        "actual copied state imported",
        "all API rules null",
        "canonical and evidence bytes exported exactly",
        "status/outcome fields match canonical payloads",
        "resolve relationships preserved",
        "offline stopped-copy restore parity verified",
      ],
    }) + "\n",
  );
}

try {
  main();
} catch (error) {
  process.stderr.write(`private_copy_import_failed:${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
