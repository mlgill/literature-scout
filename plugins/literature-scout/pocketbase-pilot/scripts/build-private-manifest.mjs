import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

function absolute(value, label) {
  if (typeof value !== "string" || !path.isAbsolute(value)) throw new Error(`${label}_must_be_absolute`);
  return value;
}

function readBytes(filePath) {
  const bytes = fs.readFileSync(filePath);
  const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!Buffer.from(content, "utf8").equals(bytes)) throw new Error("source_not_roundtripping_utf8");
  return { bytes, content };
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJson = (filePath) => JSON.parse(readBytes(filePath).content);

function checkNoCredentialFields(value) {
  if (Array.isArray(value)) {
    for (const item of value) checkNoCredentialFields(item);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (
        /(?:password|secret|session|cookie|authorization|access[_-]?token|refresh[_-]?token|api[_-]?key)/i.test(key)
      ) {
        throw new Error("credential_like_field_in_source");
      }
      checkNoCredentialFields(item);
    }
  }
}

function ensurePrivateParent(outputPath) {
  const parent = path.dirname(outputPath);
  const stat = fs.statSync(parent);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0) throw new Error("manifest_parent_must_be_private_directory");
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 4)
    throw new Error(
      "usage: build-private-manifest.mjs ABS_SOURCE_ROOT ABS_OUTPUT_FILE ABS_INTAKE_VALIDATOR ABS_DOWNLOAD_VALIDATOR",
    );
  const [sourceRootArg, outputFileArg, intakeValidatorArg, downloadValidatorArg] = args;
  const sourceRoot = absolute(sourceRootArg, "source_root");
  const outputFile = absolute(outputFileArg, "manifest_output");
  const intakeValidator = absolute(intakeValidatorArg, "intake_validator");
  const downloadValidator = absolute(downloadValidatorArg, "download_validator");
  ensurePrivateParent(outputFile);
  if (fs.existsSync(outputFile)) throw new Error("manifest_output_already_exists");

  const { loadEvents } = await import(pathToFileURL(intakeValidator).href);
  const { readHistory } = await import(pathToFileURL(downloadValidator).href);
  const profilePath = path.join(sourceRoot, "interest-profile.json");
  const intakeDirectory = path.join(sourceRoot, "events");
  const downloadDirectory = path.join(sourceRoot, "download-history");
  const profileRead = readBytes(profilePath);
  const profile = JSON.parse(profileRead.content);
  assert.equal(profile.schema_version, 1);
  assert.ok(Array.isArray(profile.feedback) && Array.isArray(profile.themes));
  checkNoCredentialFields(profile);

  const intakeValues = loadEvents(intakeDirectory);
  const downloadValues = readHistory(downloadDirectory);
  const evidenceByPath = new Map();
  const includeEvidence = (evidencePath, expectedHash) => {
    const absolutePath = absolute(evidencePath, "evidence_path");
    const { bytes, content } = readBytes(absolutePath);
    const sha = sha256(bytes);
    if (sha !== expectedHash) throw new Error("evidence_hash_changed_after_validation");
    if (!evidenceByPath.has(absolutePath))
      evidenceByPath.set(absolutePath, { path: absolutePath, sha256: sha, byte_length: bytes.byteLength, content });
  };

  const intakeRows = intakeValues.map((value) => {
    checkNoCredentialFields(value);
    includeEvidence(value.evidence_path, value.evidence_sha256);
    const sourcePath = path.join(intakeDirectory, `${value.event_id}.json`);
    const { bytes, content } = readBytes(sourcePath);
    if (JSON.parse(content).event_id !== value.event_id) throw new Error("intake_event_filename_payload_mismatch");
    return {
      event_id: value.event_id,
      status: value.status,
      run_id: value.run_id,
      path: sourcePath,
      sha256: sha256(bytes),
      content,
    };
  });
  const downloadRows = downloadValues.map((value) => {
    checkNoCredentialFields(value);
    includeEvidence(value.evidence_path, value.evidence_sha256);
    const sourcePath = path.join(downloadDirectory, `${value.event_id}.json`);
    const { bytes, content } = readBytes(sourcePath);
    if (JSON.parse(content).event_id !== value.event_id) throw new Error("download_event_filename_payload_mismatch");
    return {
      event_id: value.event_id,
      outcome: value.outcome,
      role: value.role,
      method: value.method,
      path: sourcePath,
      sha256: sha256(bytes),
      content,
    };
  });

  const sourceFiles = [
    { path: profilePath, sha256: sha256(profileRead.bytes) },
    ...intakeRows.map(({ path: sourcePath, sha256: digest }) => ({ path: sourcePath, sha256: digest })),
    ...downloadRows.map(({ path: sourcePath, sha256: digest }) => ({ path: sourcePath, sha256: digest })),
    ...[...evidenceByPath.values()].map(({ path: evidencePath, sha256: digest }) => ({
      path: evidencePath,
      sha256: digest,
    })),
  ];
  const manifest = {
    schema_version: 1,
    profile: { path: profilePath, sha256: sha256(profileRead.bytes), content: profileRead.content },
    intake_events: intakeRows,
    download_events: downloadRows,
    evidence: [...evidenceByPath.values()],
    source_files: sourceFiles,
  };
  const fd = fs.openSync(outputFile, "wx", 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(manifest, null, 2)}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  process.stdout.write(
    JSON.stringify({
      result: "manifest_written",
      intake_events: intakeRows.length,
      download_events: downloadRows.length,
      unique_evidence_files: evidenceByPath.size,
      source_files: sourceFiles.length,
      source_bytes: sourceFiles.reduce((total, row) => total + fs.statSync(row.path).size, 0),
    }) + "\n",
  );
}

main().catch((error) => {
  process.stderr.write(`manifest_build_failed:${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
