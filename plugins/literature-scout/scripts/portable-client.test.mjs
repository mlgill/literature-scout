import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installSkill } from "./install-discovery-skill.mjs";

function clientFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "readcube-remote-client-"));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true }));
  const source = fileURLToPath(new URL("../skills/discovery-intake", import.meta.url));
  const config = JSON.parse(fs.readFileSync(path.join(source, "workflow-settings.example.json"), "utf8"));
  const remote = "https://readcube-home.example.test";
  delete config.workflow_state.storage.credentials;
  Object.assign(config.workflow_state.storage, {
    base_url: remote,
    identity_field: "username",
    password_field: "password",
  });
  config.scite_recommendations = { credential_field: "credential", required_title_capability: "Recommend" };
  config.credential_reader = {};
  config.workflow_state.storage.onepassword_vault_id = "a".repeat(26);
  config.workflow_state.storage.onepassword_item_id = "b".repeat(26);
  config.scite_recommendations.onepassword_vault_id = "a".repeat(26);
  config.scite_recommendations.onepassword_item_id = "c".repeat(26);
  config.credential_reader.keychain_service = "example-keychain-entry";
  for (const field of ["profile", "history", "runs", "accepted_baseline"])
    config.workflow_state[field] = path.join(root, field);
  config.downloads.history = path.join(root, "downloads");
  const credentialCalls = path.join(root, "credential-calls");
  for (const name of ["op_binary", "security_binary"]) {
    const file = path.join(root, name);
    fs.writeFileSync(file, `#!/bin/sh\nprintf call >> '${credentialCalls}'\nprintf 'ops_fixture\\n'\n`, {
      mode: 0o700,
    });
    config.credential_reader[name] = file;
  }
  const settings = path.join(root, "client-settings.json"),
    installed = path.join(root, "installed");
  const bytes = JSON.stringify(config, null, 2) + "\n";
  fs.writeFileSync(settings, bytes);
  installSkill(source, installed, settings, path.join(root, "previous"));
  return { root, source, config, remote, settings, installed, bytes, credentialCalls };
}

function assertNoLocalServiceOrState(f) {
  for (const entry of ["pocketbase-pilot", "pb_data", "node_modules"])
    assert.equal(fs.existsSync(path.join(f.installed, entry)), false);
  for (const field of ["profile", "history", "runs", "accepted_baseline"])
    assert.equal(fs.existsSync(f.config.workflow_state[field]), false);
  assert.equal(fs.existsSync(f.config.downloads.history), false);
  assert.equal(fs.readFileSync(path.join(f.installed, "workflow-settings.json"), "utf8"), f.bytes);
}

test("installed discovery client uses explicit remote settings without a PocketBase host package or local service", async (t) => {
  const f = clientFixture(t),
    { installed, config, remote, bytes } = f;
  assert.equal(fs.readFileSync(path.join(installed, "workflow-settings.json"), "utf8"), bytes);
  const { PocketBaseStore, digest } = await import(pathToFileURL(path.join(installed, "scripts/pocketbase-store.mjs")));
  const profile = JSON.stringify({ schema_version: 1, themes: [], feedback: [] });
  const snapshot = {
    schema_version: 1,
    head: { version: 1, history_version: 0, profile_sha256: digest(profile) },
    profile: { path: "/remote/provenance/profile.json", content: profile, sha256: digest(profile) },
    evidence: [],
    intake_events: [],
    download_events: [],
  };
  const requests = [];
  const store = new PocketBaseStore({
    config: config.workflow_state.storage,
    credentials: async () => ({ identity: "fixture", password: "fixture" }),
    fetch: async (url, options) => {
      assert.equal(url.origin, remote);
      assert.equal(options.redirect, "error");
      requests.push([url.pathname, options.method]);
      const data = url.pathname.endsWith("auth-with-password")
        ? { token: "fixture-token", record: { collectionName: "discovery_workflows", active: true } }
        : snapshot;
      return { ok: true, status: 200, json: async () => data };
    },
  });
  assert.deepEqual(await store.snapshot(), snapshot);
  assert.deepEqual(requests, [
    ["/api/collections/discovery_workflows/auth-with-password", "POST"],
    ["/api/readcube/workflow/snapshot", "GET"],
  ]);
  assertNoLocalServiceOrState(f);
});

test("remote preflight preserves exact settings and reads no credentials or network", async (t) => {
  const f = clientFixture(t);
  const { verifyRemoteClient: installedVerify } = await import(
    pathToFileURL(path.join(f.installed, "scripts/remote-client.mjs"))
  );
  const originalFetch = globalThis.fetch;
  let networkRequests = 0,
    result;
  globalThis.fetch = () => {
    networkRequests++;
    throw new Error("offline preflight attempted network");
  };
  try {
    result = installedVerify(f.installed, f.remote);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(networkRequests, 0);
  assert.equal(result.status, "verified");
  assert.equal(result.credential_values_read, false);
  assert.equal(result.network_requests, 0);
  assert.equal(result.service_started, false);
  assert.equal(result.connectivity, "not-tested");
  assert.equal(fs.existsSync(f.credentialCalls), false);
  assertNoLocalServiceOrState(f);
});

test("installed client never falls back to local state when the remote store is unreachable", async (t) => {
  const f = clientFixture(t);
  const { liveStore } = await import(pathToFileURL(path.join(f.installed, "scripts/pocketbase-store.mjs")));
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url.origin, f.remote);
    requests.push([url.pathname, options.method]);
    if (url.pathname.endsWith("auth-with-password"))
      return {
        ok: true,
        status: 200,
        json: async () => ({ token: "fixture-token", record: { collectionName: "discovery_workflows", active: true } }),
      };
    throw new Error("fixture network failure");
  };
  try {
    const store = await liveStore(f.config);
    await assert.rejects(() => store.snapshot(), /pocketbase_transport_failed/);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assertNoLocalServiceOrState(f);
});
