import { backupService } from "./backup-service.mjs";
import { serviceArgs } from "./deployment.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { kopiaClient, runBackup } from "./kopia-backup.mjs";
import { readOnePasswordCredential } from "../../skills/discovery-intake/scripts/onepassword-reader.mjs";

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "readcube-kopia-test-")));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const c = JSON.parse(fs.readFileSync(new URL("../readcube-backup.example.json", import.meta.url)));
  c.execution_host = "example-mac";
  c.lan_machine = "example-mac";
  c.deployment_config = path.join(root, "deployment.json");
  c.staging_root = path.join(root, "staging");
  c.reports_root = path.join(root, "reports");
  for (const dir of [c.staging_root, c.reports_root]) fs.mkdirSync(dir, { mode: 0o700 });
  c.repository.password_reference = `op://${"a".repeat(26)}/${"b".repeat(26)}/password`;
  c.repository.unique_id = "abcdef";
  c.repository.access_key_reference = c.repository.password_reference;
  c.repository.secret_key_reference = c.repository.password_reference;
  c.repository.lan_endpoint = "192.0.2.44:443";
  c.repository.tailscale_endpoint = "198.51.100.96:443";
  const d = {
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
    d[key] = path.join(root, "service", key);
  fs.writeFileSync(c.deployment_config, JSON.stringify(d));
  let saved,
    creates = 0;
  const dep = {
    hostname: "example-mac",
    credentials: () => ({ password: "TEST_SECRET", access_key: "TEST_ACCESS_KEY", secret_key: "TEST_SECRET_KEY" }),
    state: async () => ({ head: 1 }),
    verify: () => ({ files: [{ path: "fixture" }] }),
    backup: (_, dest) => {
      saved = path.dirname(dest);
      fs.mkdirSync(dest, { mode: 0o700 });
      fs.writeFileSync(path.join(dest, "fixture"), "verified bytes");
    },
    client: () => ({
      connect() {},
      policy() {},
      unpin() {
        return "def456";
      },
      create() {
        creates++;
        return { id: "abc123", rootEntry: { obj: "k123abc" } };
      },
      restore: (_, dest) => fs.cpSync(saved, dest, { recursive: true }),
    }),
  };
  dep.restartMarker = () => ({ fixture: true });
  dep.waitForRestart = async () => {};
  c.maintenance.owner = "fixture@test";
  return { root, c, dep, creates: () => creates };
}

test("execution host mismatch blocks before filesystem preflight, credentials or mutations", async (t) => {
  const { c, dep } = fixture(t);
  fs.unlinkSync(c.deployment_config);
  const dependencies = new Proxy(
    { ...dep, hostname: "Another-Mac.local" },
    {
      get(target, key) {
        if (key !== "hostname") throw new Error("dependencies_must_not_be_accessed");
        return target[key];
      },
    },
  );
  await assert.rejects(runBackup(c, dependencies), /^Error: backup_execution_host_mismatch$/);
  assert.deepEqual(fs.readdirSync(c.staging_root), []);
  assert.deepEqual(fs.readdirSync(c.reports_root), []);
});

test("an early credential failure keeps evidence and releases its lock so the next backup succeeds", async (t) => {
  const { c, dep } = fixture(t);
  const credentials = dep.credentials;
  // The fake `security` fails and prints a would-be secret and a path; neither may reach the report.
  const security = () => ({ status: 44, stdout: "TEST_SECRET", stderr: "TEST_SECRET /Users/example/keychain" });
  dep.credentials = (config) =>
    readOnePasswordCredential(
      config.repository.password_reference,
      security,
      { USER: "fixture" },
      config.credential_reader,
    );
  await assert.rejects(runBackup(c, dep), /staging_retained_lock_released/);
  assert.equal(fs.existsSync(path.join(c.staging_root, "backup.lock")), false);
  const retained = fs.readdirSync(c.staging_root);
  assert.equal(retained.length, 1);
  const text = fs.readFileSync(
    path.join(
      c.reports_root,
      fs.readdirSync(c.reports_root).find((f) => f.endsWith("attention-required.json")),
    ),
    "utf8",
  );
  assert.equal(JSON.parse(text).reason, "credential_read_unavailable: credential_reader.keychain_service");
  assert.doesNotMatch(text, /TEST_SECRET|\/Users\/example\/keychain/);
  dep.credentials = credentials;
  assert.equal((await runBackup(c, dep)).status, "verified");
  assert.deepEqual(fs.readdirSync(c.staging_root), retained);
});

test("an early failure cannot release a replacement backup lock", async (t) => {
  const { c, dep } = fixture(t);
  const lock = path.join(c.staging_root, "backup.lock");
  dep.credentials = () => {
    fs.renameSync(lock, path.join(c.staging_root, "original.lock"));
    fs.writeFileSync(lock, JSON.stringify({ run_id: "another-backup" }), { mode: 0o600 });
    throw new Error("credential_read_unavailable");
  };
  await assert.rejects(runBackup(c, dep), /lock_identity_mismatch/);
  assert.equal(JSON.parse(fs.readFileSync(lock)).run_id, "another-backup");
});

test("successful full restore releases only owned staging, retaining reports", async (t) => {
  const { c, dep } = fixture(t),
    original = dep.client,
    events = [];
  dep.client = (...args) => {
    const client = original(...args),
      create = client.create;
    client.create = (directory, id) => {
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, "readcube-backup.json"))), c);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, "expected-state.json"))), { head: 1 });
      assert.ok(fs.existsSync(path.join(directory, "bundle-manifest.json")));
      events.push("create");
      return create(directory, id);
    };
    const restore = client.restore;
    client.restore = (...args) => {
      restore(...args);
      events.push("restored");
    };
    client.unpin = () => {
      events.push("unpin");
      return "def456";
    };
    return client;
  };
  const result = await runBackup(c, dep);
  assert.equal(result.staging_removed, true);
  assert.deepEqual(fs.readdirSync(c.staging_root), []);
  assert.deepEqual(events, ["create", "restored", "unpin"]);
  assert.ok(fs.readdirSync(c.reports_root).some((f) => f.endsWith("-complete.json")));
});

for (const failure of ["policy", "backup", "parity", "restore"])
  test(`${failure} failure retains lock and staging, blocks the next run and keeps secrets out of reports`, async (t) => {
    const { c, dep, creates } = fixture(t);
    if (failure === "policy") {
      const original = dep.client;
      dep.client = (...args) => ({
        ...original(...args),
        policy() {
          throw new Error("uncertain policy result");
        },
      });
    }
    if (failure === "backup")
      dep.backup = () => {
        throw new Error("private failure");
      };
    if (failure === "parity") {
      let count = 0;
      dep.state = async () => ({ head: count++ });
    }
    if (failure === "restore") {
      const original = dep.client;
      dep.client = (...args) => {
        const client = original(...args);
        client.restore = () => {
          throw new Error("secret must never escape");
        };
        return client;
      };
    }
    await assert.rejects(runBackup(c, dep), /staging_and_lock_retained/);
    if (failure === "parity") assert.equal(creates(), 0, "restart parity failure must be noticed before upload");
    assert.ok(fs.existsSync(path.join(c.staging_root, "backup.lock")));
    assert.ok(fs.readdirSync(c.staging_root).some((f) => f.startsWith("run-")));
    const count = creates();
    await assert.rejects(runBackup(c, dep));
    assert.equal(creates(), count);
    for (const file of fs.readdirSync(c.reports_root))
      assert.doesNotMatch(
        fs.readFileSync(path.join(c.reports_root, file), "utf8"),
        /TEST_SECRET|secret must never escape/,
      );
  });

test("reject overlapping and symlinked roots before acquiring lock", async (t) => {
  const { root, c, dep } = fixture(t);
  await assert.rejects(runBackup({ ...c, reports_root: c.staging_root }, dep), /isolated_clone/);
  const link = path.join(root, "link");
  fs.symlinkSync(c.staging_root, link);
  await assert.rejects(runBackup({ ...c, staging_root: link }, dep), /private_owned/);
});

test("Kopia isolates credentials/config, chooses correct host, and pins stable series", (t) => {
  const { root, c } = fixture(t),
    calls = [];
  const run = (binary, args, options) => {
    calls.push({ binary, args, options });
    if (args.includes("connect")) fs.writeFileSync(args[args.indexOf("--config-file") + 1], "{}");
    return {
      status: 0,
      stdout: JSON.stringify(
        args.includes("maintenance")
          ? { owner: c.maintenance.owner, quick: { enabled: false }, full: { enabled: false } }
          : { uniqueIDHex: "abcdef", contentFormat: { encryption: "AES256-GCM-HMAC-SHA256" } },
      ),
    };
  };
  const credentials = { password: "TEST_SECRET", access_key: "TEST_ACCESS_KEY", secret_key: "TEST_SECRET_KEY" };
  const client = kopiaClient(
    c,
    path.join(root, "writer.config"),
    path.join(root, "cache"),
    "example-mac",
    credentials,
    run,
    { PATH: "/bin", USER: "test", KOPIA_CONFIG_PATH: "/wrong", OP_SERVICE_ACCOUNT_TOKEN: "never-forward" },
  );
  client.connect();
  client.create("/snapshot", "testid");
  assert.ok(calls[0].args.includes("192.0.2.44:443"));
  assert.equal(calls[0].options.env.KOPIA_PASSWORD, "TEST_SECRET");
  assert.equal(calls[0].options.env.OP_SERVICE_ACCOUNT_TOKEN, undefined);
  assert.equal(calls[0].options.env.KOPIA_CONFIG_PATH, undefined);
  assert.ok(calls.at(-1).args.includes(c.source_identity));
  assert.ok(calls.at(-1).args.includes("readcube-testid"));
  assert.doesNotMatch(JSON.stringify(calls.map((c) => c.args)), /TEST_SECRET/);
  assert.ok(calls[0].args.includes("--access-key="));
  assert.ok(calls[0].args.includes("--secret-access-key="));
  kopiaClient(c, path.join(root, "other.config"), path.join(root, "cache2"), "elsewhere", credentials, run, {
    PATH: "/bin",
    USER: "test",
  }).connect();
  assert.ok(calls.at(-3).args.includes("198.51.100.96:443"));
});

test("a Kopia config file holding the secret key is removed after connect", (t) => {
  const status = 0;
  const { root, c } = fixture(t),
    config = path.join(root, "secret.config"),
    keep = path.join(root, "unrelated.config");
  fs.writeFileSync(keep, "preserve");
  const credentials = { password: "TEST_SECRET", access_key: "TEST_ACCESS_KEY", secret_key: "TEST_SECRET_KEY" };
  const run = () => {
    fs.writeFileSync(config, JSON.stringify({ secretAccessKey: credentials.secret_key }));
    return { status, stdout: "", stderr: "private output" };
  };
  const client = kopiaClient(c, config, path.join(root, "cache"), "example-mac", credentials, run, {});
  assert.throws(() => client.connect(), /new_kopia_config_removed/);
  assert.equal(fs.existsSync(config), false);
  assert.equal(fs.readFileSync(keep, "utf8"), "preserve");
});

test("native full maintenance requires exact owner and disabled automatic cycles; never force", (t) => {
  const { root, c } = fixture(t),
    calls = [];
  c.maintenance.enabled = true;
  let info = { owner: c.maintenance.owner, quick: { enabled: false }, full: { enabled: false } };
  const run = (binary, args) => {
    calls.push(args);
    return { status: 0, stdout: JSON.stringify(info) };
  };
  const client = kopiaClient(
    c,
    path.join(root, "unused.config"),
    path.join(root, "cache"),
    "example-mac",
    { password: "TEST_SECRET", access_key: "TEST_ACCESS_KEY", secret_key: "TEST_SECRET_KEY" },
    run,
    {},
  );
  client.maintenance();
  assert.ok(calls.at(-1).includes("--full"));
  assert.ok(calls.at(-1).includes("--safety=full"));
  assert.ok(!calls.flat().includes("--force"));
  for (const invalid of [
    { ...info, owner: "other@host" },
    { ...info, quick: { enabled: true } },
    { ...info, full: { enabled: true } },
  ]) {
    info = invalid;
    const before = calls.length;
    assert.throws(() => client.maintenance(), /maintenance_owner/);
    assert.equal(calls.length, before + 1);
  }
  c.maintenance.enabled = false;
  assert.throws(() => client.maintenance(), /not_enabled/);
});

test(
  "real Kopia CLI snapshot, fresh-cache restore and changed-ID unpin",
  {
    skip: process.env.READCUBE_KOPIA_TEST_BINARY
      ? false
      : "not run: missing Kopia binary (set READCUBE_KOPIA_TEST_BINARY to its absolute path)",
  },
  async (t) => {
    const { root, c, dep } = fixture(t),
      binary = process.env.READCUBE_KOPIA_TEST_BINARY,
      password = randomBytes(32).toString("hex");
    const config = path.join(root, "setup.config"),
      repo = path.join(root, "repository");
    const common = [
      "--config-file",
      config,
      "--no-persist-credentials",
      "--no-use-keychain",
      "--disable-file-logging",
      "--disable-content-log",
      "--no-progress",
    ];
    const options = {
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: root, USER: "fixture", KOPIA_PASSWORD: password },
    };
    const call = (args) => {
      const result = spawnSync(binary, [...common, ...args], options);
      assert.equal(result.status, 0, "fixture Kopia command failed (output suppressed)");
      return result.stdout;
    };
    call([
      "repository",
      "create",
      "filesystem",
      "--path",
      repo,
      "--cache-directory",
      path.join(root, "setup-cache"),
      "--no-check-for-updates",
    ]);
    call(["maintenance", "set", "--enable-quick=false", "--enable-full=false"]);
    c.kopia_binary = binary;
    c.repository.unique_id = JSON.parse(call(["repository", "status", "--json"])).uniqueIDHex;
    c.maintenance.owner = JSON.parse(call(["maintenance", "info", "--json"])).owner;
    dep.credentials = () => ({ password, access_key: "TEST_ACCESS_KEY", secret_key: "TEST_SECRET_KEY" });
    const localOnly = (exe, args, opts) => {
      const index = args.indexOf("repository");
      if (index >= 0 && args[index + 1] === "connect") {
        // Only replace the transport in this disposable acceptance test.
        const cache = args[args.indexOf("--cache-directory") + 1];
        args = [
          ...args.slice(0, index),
          "repository",
          "connect",
          "filesystem",
          "--path",
          repo,
          "--cache-directory",
          cache,
          "--no-check-for-updates",
          "--no-enable-actions",
        ];
      }
      return spawnSync(exe, args, opts);
    };
    dep.client = (...args) => kopiaClient(...args, localOnly, { PATH: process.env.PATH, HOME: root, USER: "fixture" });
    const result = await runBackup(c, dep);
    assert.equal(result.status, "verified");
    assert.match(result.snapshot_id, /^[a-f0-9]+$/);
    const snapshots = JSON.parse(call(["snapshot", "list", c.source_identity, "--all", "--json"]));
    assert.equal(snapshots.length, 1);
    assert.equal(snapshots[0].id, result.snapshot_id);
    assert.equal(snapshots[0].rootEntry.obj, result.root_id);
    assert.ok(!snapshots[0].pins?.length);
  },
);

// Exercise the real lifecycle wrapper inside runBackup, replacing only native commands
// and stopped-copy I/O. No launchd, credentials, network or production service is used.
for (const scenario of ["delayed", "copy", "readiness"])
  test(`service stop, copy and reload inside runBackup: ${scenario}`, async (t) => {
    const { c, dep, creates } = fixture(t);
    const d = JSON.parse(fs.readFileSync(c.deployment_config));
    const definition = {
      Label: d.label,
      ProgramArguments: serviceArgs(d),
      WorkingDirectory: d.working_directory,
      KeepAlive: true,
      RunAtLoad: true,
    };
    let stopped = false,
      absent = false,
      prints = 0,
      reloads = 0,
      copies = 0,
      ready = false;
    const describe = () =>
      `state = running\narguments = {\n${serviceArgs(d).join("\n")}\n}\nworking directory = ${d.working_directory}\npid = 123\n`;
    const run = (exe, args) => {
      if (exe.endsWith("plutil")) return { status: 0, stdout: JSON.stringify(definition) };
      if (exe.endsWith("sleep")) return { status: 0 };
      if (args[0] === "bootout") {
        stopped = true;
        return { status: 0 };
      }
      if (args[0] === "bootstrap") {
        assert.ok(absent);
        reloads++;
        return { status: 0, stderr: "TEST_SECRET private path" };
      }
      if (!stopped) return { status: 0, stdout: describe() };
      if (absent) return { status: 113, stderr: "Could not find service" };
      prints++;
      assert.equal(copies, 0);
      assert.equal(reloads, 0);
      if (prints <= 3) return { status: 0, stdout: describe() };
      absent = true;
      return { status: 113, stderr: "Could not find service" };
    };
    const original = dep.backup;
    dep.backup = (config, dest) =>
      backupService(config, dest, run, (...args) => {
        assert.ok(absent);
        assert.equal(reloads, 0);
        copies++;
        if (scenario === "copy") throw new Error("TEST_SECRET raw copy failure");
        return original(...args);
      });
    const originalClient = dep.client;
    dep.client = (...args) => {
      const client = originalClient(...args),
        create = client.create;
      client.create = (...a) => {
        assert.ok(ready);
        return create(...a);
      };
      return client;
    };
    dep.waitForRestart = async () => {
      assert.equal(reloads, 1);
      assert.equal(creates(), 0);
      if (scenario === "readiness") throw new Error("readiness_failed");
      ready = true;
    };
    if (scenario === "delayed") {
      assert.equal((await runBackup(c, dep)).status, "verified");
      assert.equal(prints, 4);
      assert.equal(creates(), 1);
      return;
    }
    await assert.rejects(runBackup(c, dep), /staging_and_lock_retained/);
    assert.equal(creates(), 0);
    assert.ok(fs.existsSync(path.join(c.staging_root, "backup.lock")));
    assert.ok(fs.readdirSync(c.staging_root).some((name) => name.startsWith("run-")));
    const report = JSON.parse(
      fs.readFileSync(
        path.join(
          c.reports_root,
          fs.readdirSync(c.reports_root).find((f) => f.endsWith("attention-required.json")),
        ),
      ),
    );
    assert.doesNotMatch(JSON.stringify(report), /TEST_SECRET|raw copy failure/);
    if (scenario === "copy") {
      assert.equal(reloads, 1, "service is reloaded after a failed copy");
      assert.equal(report.service_outcomes.reload.category, "succeeded");
    }
    const before = prints;
    await assert.rejects(runBackup(c, dep));
    assert.equal(prints, before);
  });
