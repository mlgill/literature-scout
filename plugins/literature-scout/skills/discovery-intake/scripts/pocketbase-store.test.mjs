// The store's behavior against a real PocketBase (lost acknowledgements, replays, expired tokens,
// profile races, no file fallback) is covered in pocketbase-pilot/scripts/*-acceptance.test.mjs.
// This file keeps only client-side rules that need no server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PocketBaseStore, digest, validateStorage, snapshotBinding, eventRow } from "./pocketbase-store.mjs";
import { checkpointStored, prepareStored, writeNew } from "./intake-workflow.mjs";
const config = {
  backend: "pocketbase",
  base_url: "http://127.0.0.1:8091",
  auth_collection: "discovery_workflows",
  onepassword_vault_id: "test_vault",
  onepassword_item_id: "test_item",
  identity_field: "username",
  password_field: "password",
};
const settings = {
  ...JSON.parse(fs.readFileSync(new URL("../workflow-settings.example.json", import.meta.url), "utf8")),
  workflow_state: { storage: config },
};
const profile = { schema_version: 1, feedback: [], themes: [] };
const row = (content, p) => ({ content, path: p, sha256: digest(content) });
function empty() {
  const p = row(JSON.stringify(profile), "/private/profile.json");
  return {
    schema_version: 1,
    head: { version: 1, history_version: 0, profile_sha256: p.sha256 },
    profile: p,
    evidence: [],
    intake_events: [],
    download_events: [],
  };
}
function fixture() {
  let state = empty(),
    writes = 0;
  const fetch = async (url, options) => {
    assert.equal(options.redirect, "error");
    const response = (status, value) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => structuredClone(value),
    });
    if (url.pathname.endsWith("auth-with-password"))
      return response(200, {
        token: "private_test_token",
        record: { collectionName: "discovery_workflows", active: true },
      });
    assert.equal(options.headers.Authorization, "private_test_token");
    if (url.pathname.endsWith("/snapshot")) return response(200, state);
    writes++;
    const body = JSON.parse(options.body);
    assert.ok(url.pathname.endsWith("/append"));
    if (
      body.expected_profile_version !== state.head.version ||
      body.expected_history_version !== state.head.history_version
    )
      return response(409, {});
    for (const evidence of body.evidence) {
      const old = state.evidence.find((row) => row.sha256 === evidence.sha256);
      if (old) assert.deepEqual(evidence, old);
      else state.evidence.push(evidence);
    }
    state.intake_events.push(...body.intake_events);
    state.download_events.push(...body.download_events);
    state.head.history_version++;
    return response(200, { schema_version: 1, head: state.head });
  };
  const store = new PocketBaseStore({
    config,
    fetch,
    credentials: async () => ({ identity: "test@example.invalid", password: "test_secret" }),
  });
  return { store, state, writes: () => writes };
}
const preview = {
  complete: true,
  libraryId: "library",
  planToken: "00000000-0000-4000-8000-000000000001",
  candidates: [{ doi: "10.1234/agent", uncertain: false, existingPaperIds: [] }],
};
function bundle() {
  const content = JSON.stringify(preview);
  const evidence = { ...row(content, "/private/evidence.json"), byte_length: Buffer.byteLength(content) };
  const e = {
    schema_version: 1,
    event_id: "unknown_1",
    run_id: "run1",
    title: "Agent paper",
    keys: ["doi:10.1234/agent"],
    status: "outcome_unknown",
    resolves: [],
    pending_files: [],
    evidence_path: evidence.path,
    evidence_sha256: evidence.sha256,
  };
  return {
    schema_version: 1,
    expected_profile_version: 1,
    expected_history_version: 0,
    evidence: [evidence],
    intake_events: [eventRow(e, "/private/events", "intake")],
    download_events: [],
  };
}
test("storage settings refuse plain http to a non-loopback host and superuser sign-in", () => {
  assert.throws(() => validateStorage({}), /explicit_storage/);
  for (const changes of [
    { base_url: "http://10.0.0.2:8091" },
    { auth_collection: "_superusers" },
    { password_field: undefined },
  ])
    assert.throws(() => validateStorage({ workflow_state: { storage: { ...config, ...changes } } }));
});
test("an append prepared against an older history is refused, not silently re-based onto the current one", async () => {
  const f = fixture();
  await f.store.append(bundle());
  const second = bundle();
  const e = JSON.parse(second.intake_events[0].content);
  e.event_id = "second";
  second.intake_events = [eventRow(e, "/private/events", "intake")];
  await assert.rejects(f.store.append(second), /stale_storage_reprepare/);
  assert.equal(f.writes(), 1);
});
test("an import preview cannot authorize a different DOI but may be retained for reconciliation", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pb-evidence-reuse-"));
  try {
    const first = path.join(dir, "first.json"),
      second = path.join(dir, "second.json");
    writeNew(first, preview);
    writeNew(second, preview);
    const f = fixture(),
      event = JSON.parse(bundle().intake_events[0].content);
    const a = await checkpointStored(
      { event: { ...event, status: "pending" }, evidence_path: first, storage_binding: snapshotBinding(f.state) },
      path.join(dir, "history"),
      settings,
      f.store,
    );
    const next = { ...event, event_id: "unknown_2", keys: ["doi:10.1234/another"] };
    await assert.rejects(
      checkpointStored(
        { event: next, evidence_path: second, storage_binding: { ...a.storage_binding, expected_history_version: 0 } },
        path.join(dir, "history"),
        settings,
        f.store,
      ),
      /stale_storage_reprepare/,
    );
    await assert.rejects(
      checkpointStored(
        { event: next, evidence_path: second, storage_binding: a.storage_binding },
        path.join(dir, "history"),
        settings,
        f.store,
      ),
      /import_preview_required/,
    );
    const b = await checkpointStored(
      {
        event: { ...event, event_id: "reconcile", status: "pending" },
        evidence_path: second,
        storage_binding: a.storage_binding,
      },
      path.join(dir, "history"),
      settings,
      f.store,
    );
    assert.equal(b.event.evidence_path, first);
    assert.equal(f.state.evidence.length, 1);
    assert.equal(f.writes(), 2);
    assert.equal(fs.readFileSync(first, "utf8"), fs.readFileSync(second, "utf8"));
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test("an old save for a duplicate record leaves the original on hold without blocking other papers", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "intake-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const history = path.join(dir, "events");
  fs.mkdirSync(history);
  const file = (name, value) => {
    const p = path.join(dir, name);
    writeNew(p, value);
    return p;
  };
  const f = fixture();
  const prior = { ...JSON.parse(bundle().intake_events[0].content), status: "pending" };
  const saved = {
    ...prior,
    event_id: "saved",
    status: "saved",
    record_id: "duplicate",
    library_id: "library",
    intake_tag: "reading-list",
    resolves: [prior.event_id],
  };
  for (const [event, proof] of [
    [prior, { libraryId: "library", paperId: "original" }],
    [
      saved,
      {
        id: "duplicate",
        collection_id: "library",
        deleted: false,
        ext_ids: { doi: "10.1234/agent" },
        user_data: { tags: ["reading-list"] },
        files: [],
      },
    ],
  ]) {
    const location = file(event.event_id, proof),
      content = fs.readFileSync(location, "utf8");
    f.state.evidence.push({ ...row(content, location), byte_length: Buffer.byteLength(content) });
    const record = eventRow({ ...event, evidence_path: location, evidence_sha256: digest(content) }, history, "intake");
    f.state.intake_events.push(record);
    fs.writeFileSync(record.path, record.content);
  }
  const request = {
    library: file("library", { complete: true, papers: [], observationTime: "2026-10-04T00:00:00Z" }),
    profile: file("profile", profile),
    history,
    batches: [
      file("batch", {
        source_runs: [],
        candidates: [
          { source: "fixture", title: "Agent paper", doi: "10.1234/agent" },
          { source: "fixture", title: "Other paper", doi: "10.1234/other" },
        ],
      }),
    ],
    run_id: "read",
    end: "2026-10-04",
    request: { kind: "discovery" },
  };
  for (const storage of [config, { backend: "files" }]) {
    const result = await prepareStored(request, { ...settings, workflow_state: { storage } }, f.store);
    assert.deepEqual(
      result.candidates.map((c) => c.status),
      ["reconcile_before_write", "needs_semantic_review"],
    );
  }
});
