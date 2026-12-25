import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { spawnFixtureServer } from "./fixture-server.mjs";

// Explicit binary selection; this never connects to an existing pilot service.
const binary = process.env.READCUBE_TEST_POCKETBASE_BINARY;
const pocketbase = {
  skip:
    binary === undefined
      ? "not run: missing PocketBase binary (set READCUBE_TEST_POCKETBASE_BINARY to its absolute path)"
      : false,
};
const pilot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const digest = (text) => createHash("sha256").update(text).digest("hex");
const row = (sourcePath, value) => {
  const content = JSON.stringify(value, null, 2) + "\n";
  return { path: sourcePath, content, sha256: digest(content) };
};
const write = (file, value) => fs.writeFileSync(file, value, { flag: "wx", mode: 0o600 });
const privateDir = (directory) => fs.mkdirSync(directory, { mode: 0o700 });

async function availablePort() {
  const reservation = net.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close((error) => (error ? reject(error) : resolve())));
  return port;
}
async function fixture(t) {
  assert.ok(
    typeof binary === "string" && path.isAbsolute(binary),
    "Set READCUBE_TEST_POCKETBASE_BINARY to an absolute executable path",
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "readcube-workflow-api-"));
  fs.chmodSync(root, 0o700);
  let cleanupServer = async () => {};
  t.after(async () => {
    await cleanupServer();
    fs.rmSync(root, { recursive: true });
  });
  const data = path.join(root, "data");
  const migrations = path.join(root, "migrations");
  privateDir(data);
  privateDir(migrations);
  const profileValue = {
    schema_version: 1,
    updated_on: "2026-10-04",
    scope: ["synthetic"],
    feedback: [{ doi: "10.5555/acceptance", verdict: "maybe", basis: "explicit synthetic feedback" }],
    themes: [{ id: "synthetic-inference", basis: "inferred", terms: ["reasoning"] }],
  };
  const profile = row(path.join(root, "source-profile.json"), profileValue);
  write(profile.path, profile.content);
  const manifest = { schema_version: 1, profile, evidence: [], intake_events: [], download_events: [] };
  const manifestPath = path.join(root, "manifest.json");
  write(manifestPath, JSON.stringify(manifest));
  for (const name of [
    "1700000000_create_pilot_collections.js",
    "1700000001_import_manifest.js",
    "1700000005_create_workflow_access.js",
  ]) {
    fs.copyFileSync(path.join(pilot, "pb_migrations", name), path.join(migrations, name), fs.constants.COPYFILE_EXCL);
  }
  const identity = "workflow-fixture@example.test";
  const password = randomBytes(32).toString("hex");
  const tokensPath = path.join(root, "synthetic-tokens.json");
  // These are unique disposable fixture credentials, not shared service secrets.
  write(
    path.join(migrations, "1700000006_fixture_accounts.js"),
    `migrate((app) => {
    const c = app.findCollectionByNameOrId('discovery_workflows');
    const user = new Record(c);
    user.set('email', ${JSON.stringify(identity)});
    user.set('password', ${JSON.stringify(password)});
    user.set('active', true); app.save(user);
    const payload = $security.parseUnverifiedJWT(user.newAuthToken());
    delete payload.exp;
    const key = user.tokenKey() + c.authToken.secret;
    const inactive = new Record(c);
    inactive.set('email', 'inactive-fixture@example.test');
    inactive.set('password', ${JSON.stringify(password)});
    inactive.set('active', false); app.save(inactive);
    const admin = new Record(app.findCollectionByNameOrId('_superusers'));
    admin.set('email', 'admin-fixture@example.test');
    admin.set('password', ${JSON.stringify(password)}); app.save(admin);
    $os.writeFile(${JSON.stringify(tokensPath)}, JSON.stringify({
      control: $security.createJWT(payload, key, 3600),
      expired: $security.createJWT(payload, key, -3600),
      inactive: inactive.newAuthToken(), admin: admin.newAuthToken()
    }), 0o600);
  });\n`,
  );
  const hooks = path.join(pilot, "pb_hooks");
  const migration = spawnSync(
    binary,
    ["migrate", "up", `--dir=${data}`, `--migrationsDir=${migrations}`, `--hooksDir=${hooks}`, "--automigrate=0"],
    {
      encoding: "utf8",
      env: { PATH: process.env.PATH, READCUBE_PILOT_MANIFEST: manifestPath },
    },
  );
  assert.ifError(migration.error);
  assert.equal(migration.status, 0, `${migration.stdout}\n${migration.stderr}`);
  const tokens = JSON.parse(fs.readFileSync(tokensPath, "utf8"));
  const port = await availablePort();
  const base = `http://127.0.0.1:${port}`;
  const { server: child, assertNoInstallerOutput } = spawnFixtureServer(
    binary,
    [
      "serve",
      `--http=127.0.0.1:${port}`,
      `--dir=${data}`,
      `--migrationsDir=${migrations}`,
      `--hooksDir=${hooks}`,
      "--automigrate=0",
      "--hooksWatch=0",
    ],
    {
      env: { PATH: process.env.PATH },
      stdio: ["ignore", "pipe", "pipe"],
    },
    data,
  );
  const closed = once(child, "close");
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await closed;
    assertNoInstallerOutput();
  };
  cleanupServer = stop;
  await new Promise((resolve, reject) => {
    let log = "";
    const consume = (chunk) => {
      log += chunk.toString();
      if (/Server started at/.test(log)) resolve();
    };
    child.stdout.on("data", consume);
    child.stderr.on("data", consume);
    child.once("error", reject);
    child.once("close", (code, signal) => reject(new Error(`fixture_server_exited:${code}:${signal}:${log}`)));
  });
  async function request(method, endpoint, token, body) {
    const headers = { "Content-Type": "application/json" };
    if (token !== null) headers.Authorization = token;
    const response = await fetch(base + endpoint, {
      method,
      headers,
      redirect: "error",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const value = await response.json();
    return { status: response.status, value };
  }
  const auth = await request("POST", "/api/collections/discovery_workflows/auth-with-password", null, {
    identity,
    password,
  });
  assert.equal(auth.status, 200);
  const token = auth.value.token;
  const snapshot = async () => {
    const result = await request("GET", "/api/readcube/workflow/snapshot", token);
    assert.equal(result.status, 200, JSON.stringify(result.value));
    return result.value;
  };
  return {
    root,
    data,
    migrations,
    hooks,
    base,
    profile,
    profileValue,
    tokens,
    token,
    identity,
    password,
    request,
    snapshot,
    stop,
  };
}

function appendBundle(f, id, head, status) {
  const evidence = row(path.join(f.root, id + "-evidence.json"), {
    complete: true,
    libraryId: "library",
    planToken: "00000000-0000-4000-8000-000000000001",
    candidates: [{ doi: "10.5555/" + id, uncertain: false, existingPaperIds: [] }],
  });
  evidence.byte_length = Buffer.byteLength(evidence.content);
  const value = {
    schema_version: 1,
    event_id: id,
    run_id: "synthetic-api-run",
    title: `Synthetic ${id}`,
    keys: [`doi:10.5555/${id}`],
    status,
    resolves: [],
    pending_files: [],
    evidence_path: evidence.path,
    evidence_sha256: evidence.sha256,
  };
  const event = { ...row(path.join(f.root, `${id}.json`), value), event_id: id, run_id: value.run_id, status };
  return {
    schema_version: 1,
    expected_history_version: head.history_version,
    expected_profile_version: head.version,
    evidence: [evidence],
    intake_events: [event],
    download_events: [],
  };
}

function downloadAppend(f, head, values) {
  const evidence = row(path.join(f.root, "download-correction-evidence.json"), {
    synthetic: "download time evidence, never inferred",
  });
  evidence.byte_length = Buffer.byteLength(evidence.content);
  const events = values.map((value) => {
    const bound = { ...value, evidence_path: evidence.path, evidence_sha256: evidence.sha256 };
    return {
      ...row(path.join(f.root, value.event_id + ".json"), bound),
      event_id: value.event_id,
      outcome: value.outcome,
      role: value.role,
      method: value.method,
    };
  });
  return {
    schema_version: 1,
    expected_history_version: head.history_version,
    expected_profile_version: head.version,
    evidence: [evidence],
    intake_events: [],
    download_events: events,
  };
}

test(
  "real PocketBase stores a download-time correction as a new immutable row and replays it without a second row",
  pocketbase,
  async (t) => {
    const f = await fixture(t);
    const original = {
      schema_version: 1,
      event_id: "download-time-original",
      observed_at: "2020-01-01T00:00:00Z",
      origin: "https://example.test",
      role: "primary",
      method: "direct",
      outcome: "verified",
      reason: "verified_file",
    };
    let before = await f.snapshot();
    const initial = downloadAppend(f, before.head, [original]);
    // Non-pretty bytes prove correction hashes cannot use reconstructed JSON.
    initial.download_events[0].content = JSON.stringify(JSON.parse(initial.download_events[0].content));
    initial.download_events[0].sha256 = digest(initial.download_events[0].content);
    assert.equal((await f.request("POST", "/api/readcube/workflow/append", f.token, initial)).status, 200);
    const target = (await f.snapshot()).download_events[0];
    const { observed_at, ...metadata } = original;
    const fix = {
      ...metadata,
      schema_version: 2,
      event_kind: "observation_correction",
      event_id: "download-time-correction",
      target_event_id: original.event_id,
      target_event_sha256: target.sha256,
      corrected_observed_at: null,
      recorded_at: new Date().toISOString(),
    };
    await t.test("correction appends one immutable row and exact replay is idempotent", async () => {
      before = await f.snapshot();
      const bundle = downloadAppend(f, before.head, [fix]);
      const result = await f.request("POST", "/api/readcube/workflow/append", f.token, bundle);
      assert.equal(result.status, 200, JSON.stringify(result.value));
      const saved = await f.snapshot();
      assert.equal(saved.download_events.length, 2);
      assert.equal(saved.head.history_version, before.head.history_version + 1);
      assert.deepEqual(
        saved.download_events.find((item) => item.event_id === target.event_id),
        target,
      );
      assert.equal((await f.request("POST", "/api/readcube/workflow/append", f.token, bundle)).status, 200);
      assert.deepEqual(await f.snapshot(), saved);
    });
  },
);

test(
  "synthetic real PocketBase workflow permissions, immutable transactions and profile concurrency",
  pocketbase,
  async (t) => {
    const f = await fixture(t);
    await t.test("auth permissions deny anonymous, expired, invalid, inactive and admin scoped access", async () => {
      const control = await f.request("GET", "/api/readcube/workflow/snapshot", f.tokens.control);
      assert.equal(control.status, 200, "Control token proves the fixture signing key is correct");
      assert.ok(
        JSON.parse(Buffer.from(f.tokens.expired.split(".")[1], "base64url").toString()).exp < Date.now() / 1000,
        "Fixture token is actually expired",
      );
      for (const [label, token] of [
        ["anonymous", null],
        ["invalid", "invalid-synthetic-token"],
        ["expired", f.tokens.expired],
        ["inactive", f.tokens.inactive],
        ["admin", f.tokens.admin],
      ]) {
        for (const [method, route, body] of [
          ["GET", "/snapshot", undefined],
          ["POST", "/append", {}],
          ["PUT", "/profile", {}],
        ]) {
          const result = await f.request(method, "/api/readcube/workflow" + route, token, body);
          assert.ok([401, 403].includes(result.status), `Unauthorized ${label} ${route}: ${result.status}`);
        }
      }
      for (const collection of [
        "profile_snapshots",
        "profile_feedback",
        "inferred_themes",
        "evidence_blobs",
        "intake_events",
        "download_events",
        "discovery_workflows",
      ]) {
        for (const token of [null, f.token]) {
          for (const [method, suffix, body] of [
            ["GET", "", undefined],
            ["GET", "/fakefixture0001", undefined],
            ["POST", "", {}],
            ["PATCH", "/fakefixture0001", {}],
            ["DELETE", "/fakefixture0001", undefined],
          ]) {
            const result = await f.request(method, `/api/collections/${collection}/records${suffix}`, token, body);
            assert.ok(
              [403, 404].includes(result.status),
              `${collection} generic ${method} must stay locked: ${result.status}`,
            );
          }
        }
      }
    });
    await t.test("atomic append, exact replay, conflicting IDs and checksum validation", async () => {
      const before = await f.snapshot();
      const bundle = appendBundle(f, "event-first", before.head, "outcome_unknown");
      const accepted = await f.request("POST", "/api/readcube/workflow/append", f.token, bundle);
      assert.equal(accepted.status, 200, JSON.stringify(accepted.value));
      const once = await f.snapshot();
      assert.equal(once.intake_events.length, 1);
      assert.equal(once.head.history_version, before.head.history_version + 1);
      assert.equal((await f.request("POST", "/api/readcube/workflow/append", f.token, bundle)).status, 200);
      assert.deepEqual(await f.snapshot(), once, "Stale exact replay has no new rows or version bump");
      const conflict = structuredClone(bundle);
      const value = JSON.parse(conflict.intake_events[0].content);
      value.title = "Conflicting content";
      conflict.intake_events[0] = { ...conflict.intake_events[0], ...row(conflict.intake_events[0].path, value) };
      assert.equal((await f.request("POST", "/api/readcube/workflow/append", f.token, conflict)).status, 409);
      const invalid = appendBundle(f, "invalid-checksum", once.head, "outcome_unknown");
      invalid.intake_events[0].sha256 = "0".repeat(64);
      assert.ok(
        [400, 409, 422].includes((await f.request("POST", "/api/readcube/workflow/append", f.token, invalid)).status),
      );
      assert.deepEqual(await f.snapshot(), once, "Rejected bundle must not leak its evidence row");
      const leaked = appendBundle(f, "private-proof", once.head, "outcome_unknown");
      const proof = leaked.evidence[0];
      Object.assign(
        proof,
        row(proof.path, {
          ...JSON.parse(proof.content),
          headers: [{ name: "Authorization", value: "Bearer synthetic" }],
        }),
      );
      proof.byte_length = Buffer.byteLength(proof.content);
      const entry = leaked.intake_events[0];
      Object.assign(entry, row(entry.path, { ...JSON.parse(entry.content), evidence_sha256: proof.sha256 }));
      assert.equal((await f.request("POST", "/api/readcube/workflow/append", f.token, leaked)).status, 400);
      assert.deepEqual(await f.snapshot(), once);
      const overlap = appendBundle(f, "duplicate-dispatch", once.head, "outcome_unknown");
      const overlapValue = JSON.parse(overlap.intake_events[0].content);
      overlap.evidence = bundle.evidence;
      overlapValue.evidence_path = bundle.evidence[0].path;
      overlapValue.evidence_sha256 = bundle.evidence[0].sha256;
      overlapValue.keys = JSON.parse(bundle.intake_events[0].content).keys;
      overlap.intake_events[0] = { ...overlap.intake_events[0], ...row(overlap.intake_events[0].path, overlapValue) };
      assert.equal(
        (await f.request("POST", "/api/readcube/workflow/append", f.token, overlap)).status,
        409,
        "New ID cannot bypass an unresolved identity checkpoint",
      );
      assert.deepEqual(await f.snapshot(), once);
    });
    await t.test(
      "concurrent append guards stale snapshots and preserves both writers after explicit reprepare",
      async () => {
        const before = await f.snapshot();
        const a = appendBundle(f, "concurrent-a", before.head, "outcome_unknown");
        const b = appendBundle(f, "concurrent-b", before.head, "outcome_unknown");
        let release;
        const gate = new Promise((resolve) => {
          release = resolve;
        });
        const writers = [a, b].map((bundle) =>
          gate.then(() => f.request("POST", "/api/readcube/workflow/append", f.token, bundle)),
        );
        release();
        const results = await Promise.all(writers);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        const fresh = await f.snapshot();
        const loser = structuredClone([a, b][results.findIndex((result) => result.status === 409)]);
        loser.expected_history_version = fresh.head.history_version;
        loser.expected_profile_version = fresh.head.version;
        assert.equal((await f.request("POST", "/api/readcube/workflow/append", f.token, loser)).status, 200);
        assert.equal((await f.snapshot()).intake_events.length, before.intake_events.length + 2);
      },
    );
    await t.test("profile compare-and-swap preserves explicit feedback versus inferred themes", async () => {
      const before = await f.snapshot();
      const update = structuredClone(f.profileValue);
      update.themes.push({ id: "new-inference", basis: "inferred", terms: ["synthetic"] });
      const profile = row(f.profile.path, update);
      const body = {
        expected_version: before.head.version,
        expected_profile_sha256: before.head.profile_sha256,
        profile,
      };
      assert.equal((await f.request("PUT", "/api/readcube/workflow/profile", f.token, body)).status, 200);
      const changed = await f.snapshot();
      assert.deepEqual(JSON.parse(changed.profile.content).feedback, f.profileValue.feedback);
      assert.deepEqual(JSON.parse(changed.profile.content).themes, update.themes);
      assert.equal(changed.head.version, before.head.version + 1);
      assert.equal((await f.request("PUT", "/api/readcube/workflow/profile", f.token, body)).status, 200);
      assert.deepEqual(await f.snapshot(), changed, "Identical profile replay must not add a revision");
      const stale = { ...body, profile: row(f.profile.path, { ...update, updated_on: "2026-10-05" }) };
      assert.equal((await f.request("PUT", "/api/readcube/workflow/profile", f.token, stale)).status, 409);
      assert.deepEqual(await f.snapshot(), changed);
      const staleAppend = appendBundle(f, "stale-profile", before.head, "outcome_unknown");
      staleAppend.expected_history_version = changed.head.history_version;
      assert.equal((await f.request("POST", "/api/readcube/workflow/append", f.token, staleAppend)).status, 409);
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const writes = ["concurrent profile A", "concurrent profile B"].map((note) =>
        gate.then(() =>
          f.request("PUT", "/api/readcube/workflow/profile", f.token, {
            expected_version: changed.head.version,
            expected_profile_sha256: changed.head.profile_sha256,
            profile: row(f.profile.path, { ...update, note }),
          }),
        ),
      );
      release();
      assert.deepEqual(
        (await Promise.all(writes)).map((r) => r.status).sort(),
        [200, 409],
        "Only one profile writer may advance the same head",
      );
    });
    await t.test(
      "an arXiv id and its DOI alias count as the same paper, so a second checkpoint is refused",
      async () => {
        const withKeys = (bundle, keys) => {
          const value = JSON.parse(bundle.intake_events[0].content);
          value.keys = keys;
          const preview = JSON.parse(bundle.evidence[0].content);
          preview.candidates[0].doi = keys[0].replace(/^doi:/, "").replace(/^arxiv:/, "10.48550/arxiv.");
          const proof = row(bundle.evidence[0].path, value.status === "pending" ? { pending: true } : preview);
          bundle.evidence = [{ ...proof, byte_length: Buffer.byteLength(proof.content) }];
          value.evidence_sha256 = proof.sha256;
          bundle.intake_events[0] = { ...bundle.intake_events[0], ...row(bundle.intake_events[0].path, value) };
          return bundle;
        };
        const first = "arxiv:2601.12345",
          second = "doi:10.48550/arxiv.2601.12345";
        const head = (await f.snapshot()).head;
        assert.equal(
          (
            await f.request(
              "POST",
              "/api/readcube/workflow/append",
              f.token,
              withKeys(appendBundle(f, "alias-first", head, "pending"), [first]),
            )
          ).status,
          200,
        );
        const fresh = (await f.snapshot()).head;
        assert.equal(
          (
            await f.request(
              "POST",
              "/api/readcube/workflow/append",
              f.token,
              withKeys(appendBundle(f, "alias-second", fresh, "outcome_unknown"), [second]),
            )
          ).status,
          409,
        );
      },
    );
    await t.test("stopped database export selects the current profile while retaining old revisions", async () => {
      const expected = await f.snapshot();
      await f.stop();
      const destination = path.join(f.root, "export");
      fs.copyFileSync(
        path.join(pilot, "pb_migrations", "1700000002_export_snapshot.js"),
        path.join(f.migrations, "1700000007_export_snapshot.js"),
        fs.constants.COPYFILE_EXCL,
      );
      const result = spawnSync(
        binary,
        [
          "migrate",
          "up",
          `--dir=${f.data}`,
          `--migrationsDir=${f.migrations}`,
          `--hooksDir=${f.hooks}`,
          "--automigrate=0",
        ],
        {
          encoding: "utf8",
          env: { PATH: process.env.PATH, READCUBE_PILOT_EXPORT_DIR: destination },
        },
      );
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      assert.equal(fs.readFileSync(path.join(destination, "profile.json"), "utf8"), expected.profile.content);
      for (const profile of [f.profile, expected.profile]) {
        assert.equal(
          fs.readFileSync(path.join(destination, "profile_snapshots", profile.sha256 + ".json"), "utf8"),
          profile.content,
        );
      }
      const exportedHead = JSON.parse(fs.readFileSync(path.join(destination, "workflow-head.json"), "utf8"));
      assert.equal(exportedHead.profile_sha256, expected.head.profile_sha256);
      assert.equal(exportedHead.version, expected.head.version);
      assert.equal(exportedHead.history_version, expected.head.history_version);
      const archivedNames = fs.readdirSync(path.join(destination, "profile_snapshots")).sort();
      assert.equal(archivedNames.length, 3, "Initial plus both accepted profile revisions are retained");
      const restored = path.join(f.root, "restored-data");
      fs.cpSync(f.data, restored, { recursive: true, errorOnExist: true, force: false });
      fs.copyFileSync(
        path.join(pilot, "pb_migrations", "1700000002_export_snapshot.js"),
        path.join(f.migrations, "1700000008_restore_export.js"),
        fs.constants.COPYFILE_EXCL,
      );
      const restoreExport = path.join(f.root, "restore-export");
      const restoredResult = spawnSync(
        binary,
        [
          "migrate",
          "up",
          `--dir=${restored}`,
          `--migrationsDir=${f.migrations}`,
          `--hooksDir=${f.hooks}`,
          "--automigrate=0",
        ],
        {
          encoding: "utf8",
          env: { PATH: process.env.PATH, READCUBE_PILOT_EXPORT_DIR: restoreExport },
        },
      );
      assert.ifError(restoredResult.error);
      assert.equal(restoredResult.status, 0, `${restoredResult.stdout}\n${restoredResult.stderr}`);
      assert.deepEqual(fs.readdirSync(path.join(restoreExport, "profile_snapshots")).sort(), archivedNames);
      for (const relative of [
        "profile.json",
        "workflow-head.json",
        ...archivedNames.map((name) => `profile_snapshots/${name}`),
        ...expected.intake_events.map((e) => `intake_events/${e.event_id}.json`),
        ...expected.evidence.map((e) => `evidence/${e.sha256}.blob`),
      ]) {
        assert.deepEqual(
          fs.readFileSync(path.join(restoreExport, relative)),
          fs.readFileSync(path.join(destination, relative)),
          `Stopped-copy restore parity: ${relative}`,
        );
      }
      const { server: restoredServer, assertNoInstallerOutput: assertRestoredNoInstallerOutput } = spawnFixtureServer(
        binary,
        [
          "serve",
          `--http=${new URL(f.base).host}`,
          `--dir=${restored}`,
          `--migrationsDir=${f.migrations}`,
          `--hooksDir=${f.hooks}`,
          "--automigrate=0",
          "--hooksWatch=0",
        ],
        {
          env: { PATH: process.env.PATH },
          stdio: ["ignore", "pipe", "pipe"],
        },
        restored,
      );
      const restoredClosed = once(restoredServer, "close");
      try {
        await new Promise((resolve, reject) => {
          let output = "";
          const consume = (bytes) => {
            output += bytes.toString();
            if (/Server started at/.test(output)) resolve();
          };
          restoredServer.stdout.on("data", consume);
          restoredServer.stderr.on("data", consume);
          restoredServer.once("error", reject);
          restoredServer.once("close", (code) => reject(new Error(`restore_server_exited:${code}:${output}`)));
        });
        assert.deepEqual(
          await f.snapshot(),
          expected,
          "Served restored DB preserves exact current profile, head versions, events and evidence",
        );
      } finally {
        if (restoredServer.exitCode === null && restoredServer.signalCode === null) restoredServer.kill("SIGTERM");
        await restoredClosed;
        assertRestoredNoInstallerOutput();
      }
    });
  },
);

test("real PocketBase adapter reconciliation, fail-closed access and file-backend parity", pocketbase, async (t) => {
  const source = process.env.READCUBE_TEST_COORDINATOR_DIRECTORY;
  assert.ok(
    typeof source === "string" && path.isAbsolute(source),
    "Set READCUBE_TEST_COORDINATOR_DIRECTORY to the coordinator scripts directory",
  );
  const { PocketBaseStore, snapshotBinding } = await import(pathToFileURL(path.join(source, "pocketbase-store.mjs")));
  const { prepareStored, checkpointStored, validateStoredInputs } = await import(
    pathToFileURL(path.join(source, "intake-workflow.mjs"))
  );
  const { readStoredHistory, recordStored } = await import(pathToFileURL(path.join(source, "download-history.mjs")));
  const f = await fixture(t);
  const config = {
    backend: "pocketbase",
    base_url: f.base,
    auth_collection: "discovery_workflows",
    onepassword_vault_id: "fixture",
    onepassword_item_id: "fixture",
    identity_field: "username",
    password_field: "password",
  };
  const credentials = async () => ({ identity: f.identity, password: f.password });
  const store = new PocketBaseStore({ config, credentials, fetch: globalThis.fetch });
  const policy = JSON.parse(fs.readFileSync(path.join(source, "../workflow-settings.example.json"), "utf8"));
  const settings = { ...policy, workflow_state: { storage: config } };
  const fileSettings = { ...policy, workflow_state: { storage: { backend: "files" } } };
  await t.test("post-commit lost acknowledgement reconciles without repeating append or profile writes", async () => {
    let appendDispatches = 0,
      profileDispatches = 0;
    const lossy = new PocketBaseStore({
      config,
      credentials,
      fetch: async (url, options) => {
        assert.equal(options.redirect, "error");
        const response = await fetch(url, options);
        if (url.pathname.endsWith("/append")) {
          appendDispatches++;
          assert.equal(response.status, 200);
          await response.arrayBuffer();
          throw new Error("synthetic_lost_ack");
        }
        if (url.pathname.endsWith("/profile")) {
          profileDispatches++;
          assert.equal(response.status, 200);
          await response.arrayBuffer();
          throw new Error("synthetic_lost_ack");
        }
        return response;
      },
    });
    const before = await store.snapshot();
    const bundle = appendBundle(f, "lost-ack", before.head, "outcome_unknown");
    const recovered = await lossy.append(bundle);
    assert.equal(recovered.intake_events.length, 1);
    assert.equal(appendDispatches, 1);
    await lossy.append(bundle);
    assert.equal(appendDispatches, 1, "Exact already-saved replay must not dispatch another write");
    const changedProfile = row(f.profile.path, { ...f.profileValue, updated_on: "2026-10-05" });
    assert.equal((await lossy.updateProfile(changedProfile, recovered.head)).profile.sha256, changedProfile.sha256);
    assert.equal(profileDispatches, 1);
  });
  await t.test("unknown precommit outcome is not retried and leaves exact remote state unchanged", async () => {
    let writes = 0;
    const blocked = new PocketBaseStore({
      config,
      credentials,
      fetch: async (url, options) => {
        if (url.pathname.endsWith("/append")) {
          writes++;
          throw new Error("synthetic_before_commit");
        }
        return fetch(url, options);
      },
    });
    const before = await store.snapshot();
    await assert.rejects(
      blocked.append(appendBundle(f, "never-dispatched", before.head, "outcome_unknown")),
      /outcome_unknown/,
    );
    assert.equal(writes, 1);
    assert.deepEqual(await store.snapshot(), before);
  });
  await t.test("expired tokens fail closed without implicit reauthentication or mutations", async () => {
    let logins = 0,
      writes = 0;
    const expired = new PocketBaseStore({
      config,
      credentials,
      fetch: async (url, options) => {
        if (url.pathname.endsWith("/auth-with-password")) {
          logins++;
          const response = await fetch(url, options),
            body = await response.json();
          body.token = f.tokens.expired;
          return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        if (options.method !== "GET") writes++;
        return fetch(url, options);
      },
    });
    await assert.rejects(expired.snapshot(), /pocketbase_http_40[13]/);
    assert.equal(logins, 1);
    assert.equal(writes, 0);
  });
  await t.test("coordinator parity, stale preparation rejection and exclusive backend writes", async () => {
    const before = await store.snapshot();
    const history = path.join(f.root, "file-events"),
      downloads = path.join(f.root, "file-downloads");
    privateDir(history);
    privateDir(downloads);
    const profilePath = path.join(f.root, "file-profile.json");
    write(profilePath, before.profile.content);
    for (const evidence of before.evidence) write(evidence.path, evidence.content);
    for (const event of before.intake_events) write(path.join(history, event.event_id + ".json"), event.content);
    const library = path.join(f.root, "library.json"),
      batch = path.join(f.root, "batch.json");
    write(library, JSON.stringify({ complete: true, observationTime: "2026-10-04T00:00:00Z", papers: [] }));
    write(
      batch,
      JSON.stringify({
        source_runs: [],
        candidates: [
          { source: "synthetic", doi: "10.5555/lost-ack", title: "Synthetic lost-ack", abstract: "reasoning" },
          { source: "synthetic", doi: "10.5555/new-candidate", title: "New synthetic reasoning paper" },
        ],
      }),
    );
    const input = {
      profile: profilePath,
      history,
      library,
      batches: [batch],
      start: "2024-10-04",
      end: "2026-10-04",
      run_id: "parity",
      request: { kind: "discovery" },
    };
    const local = await prepareStored(input, fileSettings, null);
    const remote = await prepareStored(input, settings, store);
    assert.deepEqual(remote.candidates, local.candidates);
    assert.deepEqual(remote.profile, local.profile);
    assert.equal(remote.candidates[0].status, "reconcile_before_write");
    for (let check = 0; check < 5; check++)
      assert.deepEqual(
        snapshotBinding(await store.snapshot()),
        remote.storage_binding,
        "Unchanged snapshots have stable canonical bindings",
      );
    await validateStoredInputs(remote, settings, store);
    await assert.rejects(validateStoredInputs(remote, fileSettings, null), /backend_mismatch/);
    const planned = appendBundle(f, "checkpoint-backend", before.head, "pending");
    write(planned.evidence[0].path, planned.evidence[0].content);
    const event = JSON.parse(planned.intake_events[0].content);
    const originalFiles = fs.readdirSync(history);
    const checkpoint = await checkpointStored(
      { event, evidence_path: planned.evidence[0].path, storage_binding: snapshotBinding(before) },
      history,
      settings,
      store,
    );
    assert.deepEqual(fs.readdirSync(history), originalFiles, "PocketBase checkpoint must not dual-write legacy files");
    assert.ok((await store.snapshot()).intake_events.some((item) => item.event_id === event.event_id));
    await assert.rejects(
      checkpointStored(
        { event, evidence_path: planned.evidence[0].path, storage_binding: checkpoint.storage_binding },
        history,
        settings,
        store,
      ),
      /existing_checkpoint_requires_external_reconciliation/,
    );
    await assert.rejects(validateStoredInputs(remote, settings, store), /changed_storage_reprepare/);
    const downloadEvidence = row(path.join(f.root, "download-evidence.json"), { synthetic: "verified" });
    write(downloadEvidence.path, downloadEvidence.content);
    const download = {
      schema_version: 1,
      event_id: "download-backend",
      observed_at: "2026-10-04T12:00:00Z",
      origin: "https://example.test",
      role: "primary",
      method: "direct",
      outcome: "verified",
      reason: "verified_file",
      evidence_path: downloadEvidence.path,
      evidence_sha256: downloadEvidence.sha256,
    };
    const recorded = await recordStored(
      downloads,
      { ...download, storage_binding: checkpoint.storage_binding },
      settings,
      store,
    );
    assert.deepEqual(fs.readdirSync(downloads), [], "PocketBase download history must not dual-write files");
    const state = await readStoredHistory(downloads, settings, store);
    assert.deepEqual(state.events, [recorded.event]);
    await recordStored(downloads, download, fileSettings, null);
    assert.deepEqual((await readStoredHistory(downloads, fileSettings, null)).events, state.events);
    assert.equal((await store.snapshot()).download_events.length, 1, "File backend has no remote mutation");
  });
  await t.test("stopped service causes no file fallback", async () => {
    await f.stop();
    await assert.rejects(store.snapshot(), /pocketbase_transport_failed/);
    await assert.rejects(
      readStoredHistory(path.join(f.root, "file-downloads"), settings, store),
      /pocketbase_transport_failed/,
    );
  });
});

test(
  "a new service accepts its first workflow login and snapshot without a vault or prior history",
  pocketbase,
  async (t) => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scout-")));
    const root = path.join(home, "service"),
      account = path.join(home, "provision.json"),
      settings = path.join(home, "client.json");
    const skill = path.join(pilot, "../skills/discovery-intake");
    const env = { PATH: process.env.PATH, HOME: home };
    const run = (script, args, extra, expected = 0) => {
      const result = spawnSync(process.execPath, [path.resolve(pilot, "scripts", script), ...args], {
        env: { ...env, ...extra },
        encoding: "utf8",
      });
      assert.equal(result.status, expected, result.stderr);
    };
    const port = await availablePort();
    const base_url = "http://127.0.0.1:" + port,
      email = "workflow@example.test";
    const admin = { SCOUT_POCKETBASE_ADMIN_PASSWORD: randomBytes(32).toString("hex") };
    const client = { SCOUT_POCKETBASE_IDENTITY: email, SCOUT_POCKETBASE_PASSWORD: randomBytes(32).toString("hex") };
    t.after(() => fs.rmSync(home, { recursive: true }));
    run("deployment.mjs", ["init-empty", binary, root, String(port), "test.scout." + process.pid], {});
    const file = path.join(root, "deployment.json"),
      config = JSON.parse(fs.readFileSync(file));
    write(
      account,
      JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(pilot, "provision.example.json"))), email, base_url }),
    );
    for (const password of [undefined, "a".repeat(31), "é".repeat(37)]) {
      run("bootstrap-admin.mjs", [file, account], { SCOUT_POCKETBASE_ADMIN_PASSWORD: password }, 1);
      assert(!fs.existsSync(path.join(config.migrations, "1700000004_create_local_superuser.js")));
    }
    const mixed = path.join(home, "mixed.json");
    write(mixed, JSON.stringify({ ...JSON.parse(fs.readFileSync(account)), vault_id: "a".repeat(26) }));
    run("bootstrap-admin.mjs", [file, mixed], admin, 1);
    run("bootstrap-admin.mjs", [file, account], admin);
    const { serviceArgs } = await import("./deployment.mjs");
    const [exe, ...args] = serviceArgs(config);
    const { server, assertNoInstallerOutput } = spawnFixtureServer(
      exe,
      args,
      { env, stdio: ["ignore", "pipe", "pipe"] },
      config.data,
    );
    const closed = once(server, "close");
    try {
      await new Promise((resolve, reject) => {
        server.stdout.on("data", (chunk) => {
          if (chunk.toString().includes("Server started at")) resolve();
        });
        server.once("error", reject);
        server.once("close", () => reject(new Error("fixture_start_failed")));
      });
      for (const password of [undefined, "short", admin.SCOUT_POCKETBASE_ADMIN_PASSWORD])
        run(
          "provision-workflow-account.mjs",
          ["provision-local", account],
          { ...admin, SCOUT_POCKETBASE_PASSWORD: password },
          1,
        );
      run("provision-workflow-account.mjs", ["provision-local", account], { ...admin, ...client });
      const template = JSON.parse(
        fs
          .readFileSync(path.join(skill, "workflow-settings.example.json"), "utf8")
          .replaceAll("/ABSOLUTE_PRIVATE_STATE", home),
      );
      template.workflow_state.storage.base_url = base_url;
      write(settings, JSON.stringify(template));
      const target = config.skill_directory,
        snapshot = path.join(home, "snapshot.json");
      run("../../scripts/install-discovery-skill.mjs", [skill, target, settings, path.join(home, "previous")], {});
      const command = path.join(target, "scripts/workflow-state.mjs");
      const confusing = path.join(home, "ambiguous.json");
      template.workflow_state.storage.onepassword_item_id = "a".repeat(26);
      write(confusing, JSON.stringify(template));
      for (const bad of [
        {},
        { ...client, SCOUT_WORKFLOW_SETTINGS: confusing },
        { ...client, SCOUT_WORKFLOW_SETTINGS: settings, READCUBE_WORKFLOW_SETTINGS: config.settings },
      ]) {
        run(command, ["snapshot", snapshot], bad, 1);
        assert(!fs.existsSync(snapshot));
      }
      run(command, ["snapshot", snapshot], client);
      const result = JSON.parse(fs.readFileSync(snapshot));
      assert.deepEqual(JSON.parse(result.profile.content).themes, []);
      assert.deepEqual(result.intake_events, []);
    } finally {
      server.kill("SIGTERM");
      await closed;
      assertNoInstallerOutput();
    }
  },
);
