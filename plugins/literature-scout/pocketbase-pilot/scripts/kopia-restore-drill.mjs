// First-use application recovery drill. Never promotes or registers a clone.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  absolute,
  canonicalPath,
  privateDirectory,
  assertSeparatePaths,
  inventory,
  verifyBackup,
  restoreCopy,
  writeNew,
} from "./deployment.mjs";
import { preflight, kopiaClient, loadCredentials, assertExecutionHost } from "./kopia-backup.mjs";
const check = (ok, code) => {
  if (!ok) throw new Error(code);
};

export function verifyBundle(directory) {
  privateDirectory(directory);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, "bundle-manifest.json"), "utf8"));
  check(manifest.schema_version === 1 && Array.isArray(manifest.files), "invalid_bundle_manifest");
  assert.deepEqual(
    inventory(directory).filter((f) => f.path !== "bundle-manifest.json"),
    manifest.files,
    "bundle_manifest_mismatch",
  );
  verifyBackup(path.join(directory, "stopped-copy"));
  check(fs.lstatSync(path.join(directory, "expected-state.json")).isFile(), "expected_state_required");
}

export function checkPort(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", () => reject(new Error("restore_port_unavailable")));
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () =>
      server.close((error) => (error ? reject(new Error("restore_port_check_failed")) : resolve())),
    );
  });
}

export async function restoreDrill(c, rootId, dependencies) {
  assertExecutionHost(c, dependencies.hostname);
  const source = preflight(c),
    root = c.restore_drill.root;
  check(typeof rootId === "string" && /^k[a-z0-9]+$/.test(rootId), "exact_kopia_directory_root_required");
  privateDirectory(root);
  check(canonicalPath(root) === root, "symlinked_restore_root");
  for (const value of [
    c.staging_root,
    c.reports_root,
    c.deployment_config,
    source.data,
    source.hooks,
    source.migrations,
    source.public,
    source.skill_directory,
    source.settings,
    source.provision,
    source.binary,
    source.plist,
    ...source.additional_state.map((s) => s.path),
  ])
    assertSeparatePaths(root, value);
  check(c.restore_drill.port !== source.port, "restore_port_must_differ_from_service");
  await dependencies.checkPort(c.restore_drill.port);
  const id = randomUUID(),
    directory = path.join(root, `drill-${id}`),
    label = `${c.restore_drill.label_prefix}.${id}`;
  check(label !== source.label, "restore_label_must_differ_from_service");
  fs.mkdirSync(directory, { mode: 0o700 });
  const bundle = path.join(directory, "bundle"),
    clone = path.join(directory, "clone"),
    report = path.join(directory, "application-verification.json");
  writeNew(
    path.join(directory, "request.json"),
    JSON.stringify({ root_id: rootId, port: c.restore_drill.port, label, source_config: c.deployment_config }) + "\n",
    0o600,
  );
  try {
    const client = dependencies.client(
      c,
      path.join(directory, "repository.config"),
      path.join(directory, "cache"),
      dependencies.hostname,
      dependencies.credentials(c),
    );
    client.connect();
    client.restore(rootId, bundle);
    dependencies.verifyBundle(bundle);
    const backup = path.join(bundle, "stopped-copy");
    dependencies.restoreCopy(backup, clone, c.restore_drill.port, label);
    const result = dependencies.verifyApplication(
      path.join(clone, "deployment.json"),
      backup,
      path.join(bundle, "expected-state.json"),
      report,
    );
    check(!result.error && result.status === 0, "application_restore_verification_failed");
    const verified = JSON.parse(fs.readFileSync(report, "utf8"));
    check(verified.status === "verified", "application_verification_report_required");
    dependencies.verifyBundle(bundle);
    writeNew(
      path.join(directory, "complete.json"),
      JSON.stringify({ status: "verified", root_id: rootId, report, clone_promoted: false, evidence_retained: true }) +
        "\n",
      0o600,
    );
    return { status: "verified", root_id: rootId, directory, report, clone_promoted: false, evidence_retained: true };
  } catch {
    writeNew(
      path.join(directory, "attention-required.json"),
      JSON.stringify({
        status: "failed",
        root_id: rootId,
        evidence_retained: true,
        action: "inspect_private_drill_and_confirm_no_clone_process_before_retry",
      }) + "\n",
      0o600,
    );
    throw new Error("restore_drill_failed_evidence_retained");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    check(process.argv.length === 4, "backup_config_and_exact_root_required");
    const c = JSON.parse(fs.readFileSync(absolute(process.argv[2]), "utf8"));
    const script = fileURLToPath(new URL("./verify-restored-copy.mjs", import.meta.url));
    const result = await restoreDrill(c, process.argv[3], {
      hostname: os.hostname(),
      credentials: loadCredentials,
      client: (...args) => kopiaClient(...args, spawnSync, process.env),
      checkPort,
      verifyBundle,
      restoreCopy,
      verifyApplication: (...args) =>
        spawnSync(process.execPath, [script, ...args], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          env: Object.fromEntries(
            ["HOME", "USER", "LOGNAME", "PATH", "SHELL", "LANG", "TMPDIR"]
              .filter((key) => Object.hasOwn(process.env, key))
              .map((key) => [key, process.env[key]]),
          ),
        }),
    });
    console.log(JSON.stringify(result));
  } catch {
    console.error("restore_drill_failed; private evidence retained; no clone promoted");
    process.exitCode = 1;
  }
}
