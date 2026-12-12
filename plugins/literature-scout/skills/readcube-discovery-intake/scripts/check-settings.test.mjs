// Catches: a settings check that passes a template still holding placeholders, or that fails a completed file-backend
// configuration, or that runs the credential reader. The user would start a run that stops later, or not at all.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const command = fileURLToPath(new URL("./check-settings.mjs", import.meta.url));
const example = fileURLToPath(new URL("../workflow-settings.example.json", import.meta.url));
const run = (file) => spawnSync(process.execPath, [command, file], { encoding: "utf8" });

test("the settings check names every placeholder in the example and passes a completed files-backend copy without running the credential reader", (t) => {
  const raw = run(example);
  assert.equal(raw.status, 1);
  const left = raw.stderr.split("\n").find((line) => line.startsWith("placeholder_not_replaced: "));
  assert.deepEqual(left.slice("placeholder_not_replaced: ".length).split(", ").sort(), [
    "credential_reader.keychain_service",
    "downloads.history",
    "scite_recommendations.onepassword_item_id",
    "scite_recommendations.onepassword_vault_id",
    "workflow_state.accepted_baseline",
    "workflow_state.history",
    "workflow_state.profile",
    "workflow_state.runs",
    "workflow_state.storage.onepassword_item_id",
    "workflow_state.storage.onepassword_vault_id",
  ]);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-settings-test-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const calls = path.join(root, "credential-calls"),
    config = JSON.parse(fs.readFileSync(example, "utf8"));
  for (const name of ["op_binary", "security_binary"]) {
    const file = path.join(root, name);
    fs.writeFileSync(file, `#!/bin/sh\nprintf call >> '${calls}'\n`, { mode: 0o700 });
    config.credential_reader[name] = file;
  }
  config.credential_reader.keychain_service = "example-keychain-entry";
  config.workflow_state.storage = { backend: "files" };
  for (const field of ["profile", "history", "runs", "accepted_baseline"])
    config.workflow_state[field] = path.join(root, field);
  config.downloads.history = path.join(root, "downloads");
  config.scite_recommendations.onepassword_vault_id = "a".repeat(26);
  config.scite_recommendations.onepassword_item_id = "c".repeat(26);
  const completed = path.join(root, "workflow-settings.json");
  fs.writeFileSync(completed, JSON.stringify(config));
  const ok = run(completed);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout.trim().split("\n").length, 1);
  assert.equal(JSON.parse(ok.stdout).status, "verified");
  assert.equal(fs.existsSync(calls), false, "the check ran a credential executable");
});

// Catches: a settings file written for 0.1.1 (topics without `seed_tag`) failing with a generic composition error, or
// passing and leaving recommendations unconfigured. The user upgrading would not know which key to add.
test("a 0.1.1 settings file fails naming each missing seed_tag, and a topic with both list and seed_tag is refused", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "check-settings-test-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const config = JSON.parse(fs.readFileSync(example, "utf8"));
  for (const topic of config.composition.collector.topics) delete topic.seed_tag;
  const old = path.join(root, "workflow-settings.json");
  fs.writeFileSync(old, JSON.stringify(config));
  const result = run(old);
  assert.equal(result.status, 1);
  const lines = result.stderr.trim().split("\n");
  assert.ok(
    lines.includes(
      "topic_seed_tag_missing: composition.collector.topics.0.seed_tag, composition.collector.topics.1.seed_tag",
    ),
    result.stderr,
  );
  assert.ok(!lines.some((line) => line.startsWith("invalid_setting")), result.stderr);

  // A topic seeds from the user's list or from a tag, never both: the check refuses a topic that sets both.
  const both = JSON.parse(fs.readFileSync(example, "utf8"));
  both.composition.collector.topics[0].list = "11111111-1111-4111-8111-111111111111";
  const bothFile = path.join(root, "both.json");
  fs.writeFileSync(bothFile, JSON.stringify(both));
  const refused = run(bothFile);
  assert.equal(refused.status, 1);
  assert.ok(
    refused.stderr.split("\n").includes("topic_list_and_seed_tag_both_set: composition.collector.topics.0.seed_tag"),
    refused.stderr,
  );
});
