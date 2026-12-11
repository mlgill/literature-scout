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
