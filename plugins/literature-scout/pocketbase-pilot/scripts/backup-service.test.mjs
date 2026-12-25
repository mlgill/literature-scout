import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { backupService } from "./backup-service.mjs";
import { serviceArgs } from "./deployment.mjs";
test("failed copy still reloads the exact service and refuses a changed launch definition", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "readcube-backup-control-"));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true }));
  const c = {
    schema_version: 1,
    uid: process.getuid(),
    port: 18091,
    label: "test.service",
    origins: ["http://127.0.0.1:18091"],
    additional_state: [],
  };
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
    c[key] = path.join(root, key);
  const definition = {
    Label: c.label,
    ProgramArguments: serviceArgs(c),
    WorkingDirectory: c.working_directory,
    KeepAlive: true,
    RunAtLoad: true,
  };
  const calls = [];
  let loadedArgs = serviceArgs(c);
  const run = (exe, args) => {
    calls.push([exe, args]);
    if (args[0] === "print" && calls.some(([, a]) => a[0] === "bootout"))
      return { status: 113, stderr: "Could not find service" };
    return {
      status: 0,
      stdout: exe.endsWith("plutil")
        ? JSON.stringify(definition)
        : `state = running\narguments = {\n${loadedArgs.join("\n")}\n}\nworking directory = ${c.working_directory}\n`,
    };
  };
  assert.throws(
    () =>
      backupService(c, path.join(root, "backup"), run, () => {
        throw new Error("fixture failure");
      }),
    /backup_failed_service_reload_dispatched/,
  );
  assert.equal(calls.at(-1)[1][0], "bootstrap");
  assert.equal(calls.at(-1)[1][2], c.plist);
  calls.length = 0;
  loadedArgs = ["/wrong/loaded/binary", ...serviceArgs(c).slice(1)];
  assert.throws(
    () => backupService(c, path.join(root, "backup"), run, () => {}),
    /loaded_launchagent_arguments_mismatch/,
  );
  assert.equal(
    calls.some(([, args]) => args[0] === "bootout"),
    false,
  );
  calls.length = 0;
  definition.ProgramArguments[0] = "/wrong/binary";
  assert.throws(() => backupService(c, path.join(root, "backup"), run, () => {}), /launchagent_arguments_mismatch/);
  assert.equal(calls.length, 1);
});
