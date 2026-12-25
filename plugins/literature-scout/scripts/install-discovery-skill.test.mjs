import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { installSkill } from "./install-discovery-skill.mjs";
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "discovery-install-test-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.chmodSync(root, 0o700);
  const source = path.join(root, "source"),
    dest = path.join(root, "installed"),
    backup = path.join(root, "previous"),
    settings = path.join(root, "settings.json");
  fs.mkdirSync(source, { mode: 0o700 });
  fs.writeFileSync(path.join(source, "SKILL.md"), "synthetic skill");
  fs.mkdirSync(path.join(source, "references"));
  fs.copyFileSync(
    new URL("../skills/discovery-intake/references/topic-vocabulary.json", import.meta.url),
    path.join(source, "references/topic-vocabulary.json"),
  );
  const config = JSON.parse(
    fs.readFileSync(new URL("../skills/discovery-intake/workflow-settings.example.json", import.meta.url)),
  );
  config.workflow_state.storage = { backend: "files" };
  config.credential_reader.op_binary = config.credential_reader.security_binary = process.execPath;
  fs.writeFileSync(
    settings,
    JSON.stringify(config)
      .replaceAll("/ABSOLUTE_PRIVATE_STATE", "/Users/example/state")
      .replaceAll("REPLACE_WITH_VERIFIED_VAULT_ID", "v".repeat(26))
      .replaceAll("REPLACE_WITH_VERIFIED_RECOMMEND_ITEM_ID", "r".repeat(26))
      .replaceAll("REPLACE_WITH_KEYCHAIN_SERVICE_NAME", "example-keychain-entry"),
  );
  return { root, source, dest, backup, settings };
}
test("fresh install then upgrade retains exact old code and private configuration", (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.source, "sample.csv"), "a,b");
  installSkill(f.source, f.dest, f.settings, f.backup);
  assert.equal(fs.existsSync(f.backup), false);
  fs.writeFileSync(path.join(f.source, "SKILL.md"), "updated skill");
  fs.rmSync(path.join(f.source, "sample.csv"));
  const result = installSkill(f.source, f.dest, path.join(f.dest, "workflow-settings.json"), f.backup);
  assert.equal(result.status, "verified");
  assert.equal(fs.readFileSync(path.join(f.backup, "SKILL.md"), "utf8"), "synthetic skill");
  assert.equal(fs.readFileSync(path.join(f.backup, "sample.csv"), "utf8"), "a,b");
  assert.equal(fs.readFileSync(path.join(f.dest, "SKILL.md"), "utf8"), "updated skill");
  assert.equal(fs.existsSync(path.join(f.dest, "sample.csv")), false);
  assert.deepEqual(fs.readFileSync(path.join(f.dest, "workflow-settings.json")), fs.readFileSync(f.settings));
  assert.throws(() => installSkill(f.source, f.dest, f.settings, f.backup), /backup_must_be_new/);
});
test("unknown resources and invalid settings block before moving the installed skill", (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.source, "sample.csv"), "a,b");
  installSkill(f.source, f.dest, f.settings, f.backup);
  fs.writeFileSync(path.join(f.dest, "user-file.txt"), "preserve");
  assert.throws(() => installSkill(f.source, f.dest, f.settings, f.backup), /unexpected_installed_files/);
  assert.equal(fs.existsSync(f.backup), false);
  assert.equal(fs.readFileSync(path.join(f.dest, "user-file.txt"), "utf8"), "preserve");
  fs.rmSync(path.join(f.dest, "user-file.txt"));
  fs.rmSync(path.join(f.source, "sample.csv"));
  fs.writeFileSync(path.join(f.dest, "sample.csv"), "local edit");
  assert.throws(() => installSkill(f.source, f.dest, f.settings, f.backup), /unexpected_installed_files/);
  assert.equal(fs.existsSync(f.backup), false);
  assert.equal(fs.readFileSync(path.join(f.dest, "sample.csv"), "utf8"), "local edit");
});
test("the example Mac workflow settings install unchanged without reading credentials or runtime state", (t) => {
  // The installer checks that the credential executables exist; point them at one that exists on any test machine.
  const f = fixture(t),
    config = JSON.parse(fs.readFileSync(new URL("../config/example-mac/workflow.json", import.meta.url), "utf8")),
    settings = path.join(f.root, "example-mac-workflow.json");
  config.credential_reader.op_binary = config.credential_reader.security_binary = process.execPath;
  fs.writeFileSync(settings, JSON.stringify(config, null, 2));
  installSkill(f.source, f.dest, settings, f.backup);
  assert.deepEqual(fs.readFileSync(path.join(f.dest, "workflow-settings.json")), fs.readFileSync(settings));
});
test("installing a copy of workflow-settings.example.json names every setting still holding a placeholder and installs nothing", (t) => {
  const f = fixture(t),
    example = new URL("../skills/discovery-intake/workflow-settings.example.json", import.meta.url);
  const copy = JSON.parse(fs.readFileSync(example, "utf8"));
  copy.composition.collector.topics[0].query = "REPLACE_WITH_TOPIC_QUERY";
  fs.writeFileSync(f.settings, JSON.stringify(copy));
  const run = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./install-discovery-skill.mjs", import.meta.url)), f.source, f.dest, f.settings, f.backup],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 1);
  for (const setting of [
    "downloads.history",
    "workflow_state.storage.onepassword_vault_id",
    "workflow_state.storage.onepassword_item_id",
    "workflow_state.profile",
    "scite_recommendations.onepassword_item_id",
    "composition.collector.topics.0.query",
  ])
    assert.match(run.stderr, new RegExp(setting.replaceAll(".", "\\.")));
  assert.equal(fs.existsSync(f.dest), false);
});
test("a missing backup parent directory was reported only as skill_install_failed; the installer now names it and leaves the installed skill in place", (t) => {
  const f = fixture(t);
  installSkill(f.source, f.dest, f.settings, f.backup);
  fs.writeFileSync(path.join(f.source, "SKILL.md"), "updated skill");
  const missingParent = path.join(f.root, "backups-not-created");
  const run = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./install-discovery-skill.mjs", import.meta.url)),
      f.source,
      f.dest,
      f.settings,
      path.join(missingParent, "previous"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 1);
  assert.match(run.stderr, /backup_parent_directory_missing/);
  assert.equal(fs.readFileSync(path.join(f.dest, "SKILL.md"), "utf8"), "synthetic skill");
  assert.equal(fs.existsSync(missingParent), false);
});
