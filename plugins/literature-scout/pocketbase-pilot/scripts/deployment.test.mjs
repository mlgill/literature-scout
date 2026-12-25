import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  inventory,
  digest,
  validateConfig,
  plist,
  initializeCopy,
  backupStopped,
  verifyBackup,
  restoreCopy,
} from "./deployment.mjs";
import { validateProvisionConfig } from "./provision-workflow-account.mjs";
import { bootstrapAdmin } from "./bootstrap-admin.mjs";
import { recoveryInputs } from "./verify-restored-copy.mjs";
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "readcube-deployment-test-"));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true }));
  return root;
}
const provision = {
  schema_version: 1,
  vault_id: "a".repeat(26),
  admin_item_id: "b".repeat(26),
  op_binary: "/test/op",
  email: "admin@example.test",
  workflow_title: "Fixture",
  base_url: "http://127.0.0.1:8091",
  tailnet_url: null,
};
test("provisioning refuses a non-loopback target, so the admin password cannot leave this machine", () => {
  const c = provision;
  assert.deepEqual(validateProvisionConfig(c), c);
  assert.throws(() => validateProvisionConfig({ ...c, base_url: "https://outside.test" }));
});

test("provisioning refuses to hand the administrator login to the workflow", (t) => {
  const root = fixture(t);
  const file = path.join(root, "provision.json");
  const config = { ...provision, op_binary: path.join(root, "op"), workflow_title: "Administrator" };
  fs.writeFileSync(file, JSON.stringify(config));
  const login = {
    id: config.admin_item_id,
    vault: { id: config.vault_id },
    title: config.workflow_title,
    category: "LOGIN",
    fields: [
      { purpose: "USERNAME", value: config.email },
      { purpose: "PASSWORD", value: "fixture".repeat(6) },
    ],
  };
  fs.writeFileSync(config.op_binary, "#!/bin/sh\necho '" + JSON.stringify(login) + "'\n", { mode: 0o700 });
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "data:text/javascript,globalThis.fetch=()=>process.exit(3)",
      path.join(import.meta.dirname, "provision-workflow-account.mjs"),
      "provision-local",
      file,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1, "refuse before using the shared login");
  assert.match(result.stderr, /separate_workflow_login_required/);
  assert.equal(result.stdout, "");
});
const binary = process.env.READCUBE_TEST_POCKETBASE_BINARY;
test(
  "pinned fresh initialization, stdin-only admin bootstrap and stopped backup restore are reproducible",
  {
    skip:
      binary === undefined
        ? "not run: missing PocketBase binary (set READCUBE_TEST_POCKETBASE_BINARY to its absolute path)"
        : false,
  },
  (t) => {
    const root = fixture(t);
    assert.ok(typeof binary === "string" && path.isAbsolute(binary), "Explicit binary required");
    const content = JSON.stringify({ schema_version: 1, feedback: [], themes: [] });
    const manifest = path.join(root, "manifest.json");
    fs.writeFileSync(
      manifest,
      JSON.stringify({
        schema_version: 1,
        profile: { path: path.join(root, "profile.json"), content, sha256: digest(content) },
        evidence: [],
        intake_events: [],
        download_events: [],
      }),
    );
    const service = path.join(root, "service");
    initializeCopy(binary, manifest, service, 18091, "test.readcube." + process.pid);
    const c = JSON.parse(fs.readFileSync(path.join(service, "deployment.json"), "utf8"));
    fs.mkdirSync(c.skill_directory, { mode: 0o700 });
    fs.writeFileSync(path.join(c.skill_directory, "SKILL.md"), "fixture");
    const runs = path.join(service, "runs"),
      baseline = path.join(runs, "baseline.json");
    fs.mkdirSync(runs, { mode: 0o700 });
    fs.writeFileSync(baseline, JSON.stringify({ member_count: 0, papers: [], tag_assignments: 0 }));
    c.additional_state = [{ name: "runs", path: runs }];
    fs.writeFileSync(
      c.settings,
      JSON.stringify({
        workflow_state: {
          runs,
          accepted_baseline: baseline,
          storage: { backend: "pocketbase", base_url: "http://127.0.0.1:18091" },
        },
      }),
    );
    assert.equal(validateConfig(c), c);
    assert.match(plist(c), /127\.0\.0\.1:18091/);
    assert.match(plist(c), /--automigrate=0/);
    assert.ok(
      !fs.existsSync(path.join(c.migrations, "1700000002_export_snapshot.js")),
      "No export side effects at startup",
    );
    const p = { ...provision, op_binary: "/synthetic/op", base_url: "http://127.0.0.1:18091" };
    fs.writeFileSync(c.provision, JSON.stringify(p));
    const password = "synthetic-not-a-real-secret-".repeat(2);
    let migrationInput;
    const run = (exe, args, options) => {
      if (exe === "/synthetic/op")
        return {
          status: 0,
          stdout: JSON.stringify({
            id: p.admin_item_id,
            vault: { id: p.vault_id },
            category: "LOGIN",
            fields: [
              { purpose: "USERNAME", value: p.email },
              { purpose: "PASSWORD", value: password },
            ],
          }),
        };
      migrationInput = options.input;
      assert.ok(!JSON.stringify(args).includes(password));
      assert.ok(!JSON.stringify(options.env).includes(password));
      const result = spawnSync(exe, args, options);
      assert.equal(result.status, 0, (result.stdout + "\n" + result.stderr).replaceAll(password, "[synthetic secret]"));
      return result;
    };
    assert.equal(bootstrapAdmin(c, p, run).status, "bootstrap_migration_completed");
    assert.equal(JSON.parse(migrationInput).password, password);
    assert.throws(() => bootstrapAdmin(c, p, run), /already_present/);
    const backup = path.join(root, "backup");
    assert.throws(() => backupStopped({ ...c, additional_state: [] }, backup), /unique_backup_mapping/);
    const alias = path.join(root, "alias");
    fs.symlinkSync(service, alias);
    const nested = path.join(alias, "runs", "nested");
    assert.throws(() => backupStopped(c, nested), /isolated_clone_required/);
    assert.equal(fs.existsSync(nested), false);
    assert.equal(backupStopped(c, backup).status, "verified");
    verifyBackup(backup);
    const restored = path.join(root, "restored");
    assert.equal(restoreCopy(backup, restored, 18092, "test.restore." + process.pid).status, "restored-stopped-copy");
    assert.deepEqual(inventory(path.join(restored, "data")), inventory(c.data));
    const restoredSettings = JSON.parse(fs.readFileSync(path.join(restored, "workflow-settings.json"), "utf8"));
    assert.equal(restoredSettings.workflow_state.storage.base_url, "http://127.0.0.1:18092");
    fs.renameSync(service, path.join(root, "original-unavailable"));
    assert.equal(
      recoveryInputs(path.join(restored, "deployment.json"), backup).baselineBytes.toString(),
      JSON.stringify({ member_count: 0, papers: [], tag_assignments: 0 }),
    );
    const badConfig = JSON.parse(fs.readFileSync(path.join(backup, "deployment.json")));
    badConfig.additional_state = [];
    fs.writeFileSync(path.join(backup, "deployment.json"), JSON.stringify(badConfig));
    const backupManifest = JSON.parse(fs.readFileSync(path.join(backup, "backup-manifest.json")));
    backupManifest.files = inventory(backup).filter((row) => row.path !== "backup-manifest.json");
    fs.writeFileSync(path.join(backup, "backup-manifest.json"), JSON.stringify(backupManifest));
    const rejected = path.join(root, "unmapped-restore");
    assert.throws(() => restoreCopy(backup, rejected, 18093, "test.unmapped"), /unique_backup_mapping/);
    assert.equal(fs.existsSync(rejected), false);
    fs.writeFileSync(path.join(backup, "data", "unexpected"), "tampering");
    assert.throws(() => verifyBackup(backup), /backup_hash_or_scope_mismatch/);
  },
);
