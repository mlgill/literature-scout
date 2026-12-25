import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { installLanProxy } from "./install-lan-proxy.mjs";

function fixture(t, initiallyLoaded) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "proxy-install-"));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = {
    uid: process.getuid(),
    label: "com.example.proxy",
    directory: path.join(root, "runtime"),
    plist: path.join(root, "proxy.plist"),
    listen_url: "http://192.168.0.10:8091",
    upstream_url: "http://127.0.0.1:8091",
    launch_path: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
  };
  const configPath = path.join(root, "desired.json"),
    backup = path.join(root, "backup");
  const legacy = { ...config, node_binary: "/opt/homebrew/bin/node" };
  delete legacy.launch_path;
  const oldSpec = {
    Label: config.label,
    WorkingDirectory: config.directory,
    ProgramArguments: [
      legacy.node_binary,
      path.join(config.directory, "lan-proxy.mjs"),
      config.listen_url,
      config.upstream_url,
    ],
  };
  fs.mkdirSync(config.directory, { mode: 0o700 });
  fs.writeFileSync(config.plist, JSON.stringify(oldSpec), { mode: 0o600 });
  fs.writeFileSync(path.join(config.directory, "lan-proxy.mjs"), "// original proxy\n", { mode: 0o600 });
  fs.writeFileSync(path.join(config.directory, "config.json"), JSON.stringify(legacy), { mode: 0o600 });
  const original = new Map(
    [config.plist, path.join(config.directory, "lan-proxy.mjs"), path.join(config.directory, "config.json")].map(
      (file) => [file, fs.readFileSync(file)],
    ),
  );
  fs.writeFileSync(configPath, JSON.stringify(config));
  const state = {
    spec: initiallyLoaded ? oldSpec : null,
    failures: 0,
    calls: [],
    wrongPath: false,
    inspectionError: false,
    bootoutDelay: 0,
    pendingPrints: null,
    pauses: 0,
    pauseFailures: 0,
  };
  function runner(binary, args, options) {
    if (binary === "/bin/sleep") {
      assert.deepEqual(args, ["0.1"]);
      state.pauses++;
      if (state.pauseFailures > 0) {
        state.pauseFailures--;
        return { status: 1, stdout: "", stderr: "synthetic wait failure" };
      }
      return { status: 0, stdout: "", stderr: "" };
    }
    if (binary !== "/bin/launchctl") {
      assert(["/usr/bin/env", "/usr/bin/plutil"].includes(binary));
      return spawnSync(binary, args, options);
    }
    state.calls.push(args);
    const ok = (stdout) => ({ status: 0, stdout, stderr: "" });
    const absent = () => ({ status: 113, stdout: "", stderr: "Could not find service" });
    if (args[0] === "print") {
      if (state.inspectionError) return { status: 1, stdout: "", stderr: "Operation not permitted" };
      if (state.pendingPrints === 0) {
        state.spec = null;
        state.pendingPrints = null;
      } else if (state.pendingPrints !== null) state.pendingPrints--;
      if (!state.spec) return absent();
      return ok(
        `service = {\n path = ${config.plist}\n arguments = {\n${state.spec.ProgramArguments.join("\n")}\n }\n environment = {\n PATH => ${state.wrongPath ? "/wrong/path" : state.spec.EnvironmentVariables?.PATH}\n }\n}`,
      );
    }
    if (args[0] === "bootout") {
      assert.equal(args[1], `gui/${config.uid}/${config.label}`);
      state.pendingPrints = state.bootoutDelay;
      return ok("");
    }
    assert.deepEqual(args, ["bootstrap", `gui/${config.uid}`, config.plist]);
    assert.equal(state.spec, null, "bootstrap must wait until launchd removes the old registration");
    if (state.failures > 0) {
      state.failures--;
      return { status: 1, stdout: "", stderr: "synthetic failure" };
    }
    const parsed = spawnSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", config.plist], { encoding: "utf8" });
    assert.equal(parsed.status, 0, parsed.stderr);
    state.spec = JSON.parse(parsed.stdout);
    return ok("");
  }
  return {
    config,
    configPath,
    backup,
    original,
    state,
    runner,
    save: () => fs.writeFileSync(configPath, JSON.stringify(config)),
  };
}

const mac = { skip: process.platform !== "darwin" ? "not run: needs macOS (launchd plist tools)" : false };
test(
  "migrates a loaded legacy proxy to node on the explicit PATH, and reloads again when only PATH changes",
  mac,
  (t) => {
    const f = fixture(t, true);
    const result = installLanProxy(f.configPath, f.backup, f.runner);
    assert.equal(result.status, "proxy_deployed_health_unverified");
    assert.deepEqual(f.state.spec.ProgramArguments, [
      "/usr/bin/env",
      "node",
      path.join(f.config.directory, "lan-proxy.mjs"),
      f.config.listen_url,
      f.config.upstream_url,
    ]);
    assert.deepEqual(f.state.spec.EnvironmentVariables, { PATH: f.config.launch_path });
    assert.deepEqual(
      f.state.calls.filter((args) => args[0] !== "print").map((args) => args[0]),
      ["bootout", "bootstrap"],
    );
    for (const [file, bytes] of f.original)
      assert.deepEqual(fs.readFileSync(path.join(f.backup, path.basename(file))), bytes);
    f.config.launch_path += ":/usr/sbin";
    f.save();
    f.state.calls.length = 0;
    installLanProxy(f.configPath, f.backup + "-second", f.runner);
    assert.equal(f.state.spec.EnvironmentVariables.PATH, f.config.launch_path);
    assert.deepEqual(
      f.state.calls.filter((args) => args[0] !== "print").map((args) => args[0]),
      ["bootout", "bootstrap"],
    );
  },
);

test("waits for delayed bootout before replacing any original deployment file", mac, (t) => {
  const f = fixture(t, true);
  f.state.bootoutDelay = 3;
  const runner = (binary, args, options) => {
    if (binary === "/bin/sleep") {
      for (const [file, bytes] of f.original) assert.deepEqual(fs.readFileSync(file), bytes);
    }
    return f.runner(binary, args, options);
  };
  assert.equal(installLanProxy(f.configPath, f.backup, runner).status, "proxy_deployed_health_unverified");
  assert.equal(f.state.pauses, 3);
  assert.deepEqual(
    f.state.calls.filter((args) => args[0] !== "print").map((args) => args[0]),
    ["bootout", "bootstrap"],
  );
});

test("restores exact previous files and old registration when new bootstrap fails", mac, (t) => {
  const f = fixture(t, true);
  f.state.failures = 1;
  assert.throws(() => installLanProxy(f.configPath, f.backup, f.runner), /proxy_deployment_failed_previous_restored/);
  for (const [file, bytes] of f.original) assert.deepEqual(fs.readFileSync(file), bytes);
  assert.equal(f.state.spec.ProgramArguments[0], "/opt/homebrew/bin/node");
  assert.deepEqual(
    f.state.calls.filter((args) => args[0] !== "print").map((args) => args[0]),
    ["bootout", "bootstrap", "bootstrap"],
  );
});

test("refuses to stop a loaded job that is not the saved proxy", mac, (t) => {
  const f = fixture(t, true);
  f.state.spec.ProgramArguments[1] = "/unrelated/service.mjs";
  assert.throws(() => installLanProxy(f.configPath, f.backup, f.runner), /loaded_proxy_identity_mismatch/);
  assert(!fs.existsSync(f.backup));
  assert(f.state.calls.every((args) => args[0] === "print"));
});

test("fails before stopping the running proxy when node cannot resolve or PATH is missing", mac, (t) => {
  const f = fixture(t, true);
  f.config.launch_path = f.config.directory;
  f.save();
  assert.throws(() => installLanProxy(f.configPath, f.backup, f.runner), /node_unavailable_on_launch_path/);
  delete f.config.launch_path;
  f.save();
  assert.throws(() => installLanProxy(f.configPath, f.backup, f.runner), /explicit_launch_path_required/);
  assert.equal(f.state.calls.length, 0);
  assert(!fs.existsSync(f.backup));
});
