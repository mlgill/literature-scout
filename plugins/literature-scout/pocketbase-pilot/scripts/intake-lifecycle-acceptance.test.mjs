import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { spawnFixtureServer } from "./fixture-server.mjs";

// Real disposable PocketBase + installed coordinator modules. The external
// provider boundary is deliberately simulated; no production service is used.
const pilot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const binary = process.env.READCUBE_TEST_POCKETBASE_BINARY;
const source = process.env.READCUBE_TEST_COORDINATOR_DIRECTORY;
const pocketbase = {
  skip:
    binary === undefined
      ? "not run: missing PocketBase binary (set READCUBE_TEST_POCKETBASE_BINARY to its absolute path)"
      : false,
};
if (binary !== undefined) assert.ok(path.isAbsolute(binary), "Explicit test PocketBase binary required");
assert.ok(typeof source === "string" && path.isAbsolute(source), "Explicit coordinator directory required");
const { PocketBaseStore, snapshotBinding, evidenceRow, eventRow } = await import(
  pathToFileURL(path.join(source, "pocketbase-store.mjs"))
);
const { prepareStored, reviewedPlan, checkpointStored, validateStoredInputs, plan } = await import(
  pathToFileURL(path.join(source, "intake-workflow.mjs"))
);
const digest = (value) => createHash("sha256").update(value).digest("hex");
const write = (file, value) =>
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "readcube-intake-lifecycle-"));
  fs.chmodSync(root, 0o700);
  const data = path.join(root, "data"),
    migrations = path.join(root, "migrations"),
    history = path.join(root, "history");
  for (const directory of [data, migrations, history]) fs.mkdirSync(directory, { mode: 0o700 });
  const profilePath = path.join(root, "profile.json");
  const profile = {
    schema_version: 1,
    feedback: [],
    themes: [{ id: "reasoning", basis: "inferred", terms: ["reasoning"] }],
  };
  write(profilePath, profile);
  const content = fs.readFileSync(profilePath, "utf8");
  const manifest = path.join(root, "manifest.json");
  write(manifest, {
    schema_version: 1,
    profile: { path: profilePath, content, sha256: digest(content) },
    evidence: [],
    intake_events: [],
    download_events: [],
  });
  for (const name of [
    "1700000000_create_pilot_collections.js",
    "1700000001_import_manifest.js",
    "1700000005_create_workflow_access.js",
  ]) {
    fs.copyFileSync(path.join(pilot, "pb_migrations", name), path.join(migrations, name), fs.constants.COPYFILE_EXCL);
  }
  const login = { identity: "lifecycle@example.test", password: randomBytes(32).toString("hex") };
  fs.writeFileSync(
    path.join(migrations, "1700000006_fixture_account.js"),
    `migrate(app => {
    const r = new Record(app.findCollectionByNameOrId('discovery_workflows'));
    r.set('email', ${JSON.stringify(login.identity)}); r.set('password', ${JSON.stringify(login.password)});
    r.set('active', true); app.save(r);
    const admin = new Record(app.findCollectionByNameOrId('_superusers'));
    admin.set('email', 'lifecycle-admin@example.test');
    admin.set('password', ${JSON.stringify(randomBytes(32).toString("hex"))}); app.save(admin);
  });`,
    { flag: "wx", mode: 0o600 },
  );
  const hooks = path.join(pilot, "pb_hooks");
  const migrated = spawnSync(
    binary,
    ["migrate", "up", `--dir=${data}`, `--migrationsDir=${migrations}`, `--hooksDir=${hooks}`, "--automigrate=0"],
    { encoding: "utf8", env: { PATH: process.env.PATH, READCUBE_PILOT_MANIFEST: manifest } },
  );
  assert.ifError(migrated.error);
  assert.equal(migrated.status, 0, migrated.stderr);
  const reservation = net.createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const { server, assertNoInstallerOutput } = spawnFixtureServer(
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
    { env: { PATH: process.env.PATH }, stdio: ["ignore", "pipe", "pipe"] },
    data,
  );
  const closed = once(server, "close");
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) server.kill("SIGTERM");
    await closed;
    fs.rmSync(root, { recursive: true });
    assertNoInstallerOutput();
  });
  await new Promise((resolve, reject) => {
    let output = "";
    const consume = (bytes) => {
      output += bytes.toString();
      if (output.includes("Server started at")) resolve();
    };
    server.stdout.on("data", consume);
    server.stderr.on("data", consume);
    server.once("error", reject);
    server.once("close", (code) => reject(new Error(`fixture_start_failed:${code}:${output}`)));
  });
  const config = {
    backend: "pocketbase",
    base_url: `http://127.0.0.1:${port}`,
    auth_collection: "discovery_workflows",
    onepassword_vault_id: "fixture",
    onepassword_item_id: "fixture",
    identity_field: "username",
    password_field: "password",
  };
  const policy = JSON.parse(fs.readFileSync(path.join(source, "../workflow-settings.example.json"), "utf8"));
  const settings = { ...policy, workflow_state: { storage: config } };
  const freshStore = (fetcher) => new PocketBaseStore({ config, credentials: async () => login, fetch: fetcher });
  const store = freshStore(globalThis.fetch);
  const batch = path.join(root, "batch.json");
  write(batch, {
    source_runs: [{ source: "synthetic", status: "ok" }],
    candidates: [
      { source: "synthetic", title: "Synthetic reasoning lifecycle", doi: "10.5555/lifecycle", abstract: "reasoning" },
    ],
  });
  let sequence = 0;
  const input = (papers) => {
    const library = path.join(root, `library-${sequence++}.json`);
    write(library, { complete: true, observationTime: "2026-10-04T00:00:00Z", papers });
    return {
      profile: profilePath,
      history,
      library,
      batches: [batch],
      start: "2024-10-04",
      end: "2026-10-04",
      run_id: "synthetic-lifecycle",
      request: { kind: "discovery" },
    };
  };
  const preview = path.join(root, "preview.json");
  write(preview, {
    complete: true,
    libraryId: "synthetic-library",
    planToken: "00000000-0000-4000-8000-000000000001",
    candidates: [{ doi: "10.5555/lifecycle", uncertain: false, existingPaperIds: [] }],
  });
  const event = {
    schema_version: 1,
    event_id: "before-dispatch",
    run_id: "synthetic-lifecycle",
    title: "Synthetic reasoning lifecycle",
    keys: ["doi:10.5555/lifecycle"],
    status: "outcome_unknown",
    resolves: [],
    pending_files: [],
  };
  const paper = {
    id: "synthetic-record",
    collection_id: "synthetic-library",
    deleted: false,
    ext_ids: { doi: "10.5555/lifecycle" },
    article: { title: event.title },
    list_ids: ["synthetic-intake"],
    files: [],
    user_data: { tags: ["keep-user-tag", "reading-list"] },
    rating: 4,
    notes: "preserve user notes",
  };
  const exportStopped = async () => {
    server.kill("SIGTERM");
    await closed;
    const output = path.join(root, "export");
    fs.copyFileSync(
      path.join(pilot, "pb_migrations", "1700000002_export_snapshot.js"),
      path.join(migrations, "1700000007_export_snapshot.js"),
    );
    const result = spawnSync(
      binary,
      ["migrate", "up", "--dir=" + data, "--migrationsDir=" + migrations, "--hooksDir=" + hooks, "--automigrate=0"],
      { encoding: "utf8", env: { PATH: process.env.PATH, READCUBE_PILOT_EXPORT_DIR: output } },
    );
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(fs.readFileSync(path.join(output, "export-manifest.json")));
  };
  return {
    root,
    exportStopped,
    history,
    profilePath,
    config,
    login,
    settings,
    store,
    freshStore,
    input,
    preview,
    event,
    paper,
  };
}

async function selected(f, event) {
  const request = { ...f.input([]), run_id: event.run_id };
  const put = (name, data) => {
    const file = path.join(f.root, event.event_id + "-" + name + ".json");
    write(file, data);
    return file;
  };
  request.batches = [
    put("batch", {
      source_runs: [],
      candidates: [
        { source: "synthetic", title: event.title, doi: event.keys[0].slice(4) },
        { source: "synthetic", title: "Skipped paper", doi: "10.5555/skipped" },
      ],
    }),
  ];
  const prepared = await prepareStored(request, f.settings, f.store);
  const file = put("request", request);
  prepared.request_binding = { path: file, sha256: digest(fs.readFileSync(file)) };
  prepared.candidates[0].review = {
    decision: "select",
    reason: "synthetic lifecycle acceptance only",
    identity_verified: true,
    related_versions_checked: true,
    first_publication_date: "2026-09-01",
    date_source: "https://example.test/date",
    access: "open_access",
    access_source: "https://example.test/paper",
  };
  assert.equal(plan(prepared, f.settings)[0].action, "guarded_save_with_documents");

  prepared.candidates[1].review = { decision: "skip", reason: "Different subject" };
  const result = await reviewedPlan(put("reviewed", prepared), f.settings, f.store);
  return { plan_path: put("plan", result), candidate_id: result.actions[0].candidate_id };
}

test(
  "real database checkpoint survives SIGKILL and prevents dispatch replay until exact save reconciliation",
  pocketbase,
  async (t) => {
    const f = await fixture(t);
    const prepared = await prepareStored(f.input([]), f.settings, f.store);
    const request = {
      ...(await selected(f, f.event)),
      event: f.event,
      evidence_path: f.preview,
      storage_binding: prepared.storage_binding,
    };
    const skipped = { ...f.event, keys: ["doi:10.5555/skipped"], title: "Skipped paper" };
    const skippedProof = JSON.parse(fs.readFileSync(f.preview));
    skippedProof.candidates[0].doi = "10.5555/skipped";
    const proofPath = path.join(f.root, "skipped.json");
    write(proofPath, skippedProof);
    await assert.rejects(
      checkpointStored({ ...request, event: skipped, evidence_path: proofPath }, f.history, f.settings, f.store),
      /import_selection_mismatch/,
    );
    await assert.rejects(
      checkpointStored(
        { ...request, storage_binding: { ...request.storage_binding, sha256: "a".repeat(64) } },
        f.history,
        f.settings,
        f.store,
      ),
      /stale_storage_reprepare/,
    );
    assert.equal((await f.store.snapshot()).intake_events.length, 0);
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
    import { PocketBaseStore } from ${JSON.stringify(pathToFileURL(path.join(source, "pocketbase-store.mjs")).href)};
    import { checkpointStored } from ${JSON.stringify(pathToFileURL(path.join(source, "intake-workflow.mjs")).href)};
    process.on('message', async input => {
      try {
        const store = new PocketBaseStore({ config: input.config, credentials: async () => input.login, fetch: globalThis.fetch });
        const result = await checkpointStored(input.request, input.history, input.settings, store);
        process.send({ checkpoint: result });
      } catch (error) { process.send({ error: error.message }); }
    });
  `,
      ],
      { stdio: ["ignore", "ignore", "pipe", "ipc"] },
    );
    const closed = once(child, "close");
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await closed;
    });
    const message = once(child, "message");
    child.send({ config: f.config, login: f.login, request, history: f.history, settings: f.settings });
    const [result] = await message;
    assert.equal(result.error, undefined);
    // Kill a real worker after durable checkpoint publication, before dispatch.
    child.kill("SIGKILL");
    const [, signal] = await closed;
    assert.equal(signal, "SIGKILL");
    const restarted = f.freshStore(globalThis.fetch);
    const beforeDispatch = await prepareStored(f.input([]), f.settings, restarted);
    assert.equal(beforeDispatch.candidates[0].status, "reconcile_before_write");
    assert.equal(plan(beforeDispatch, f.settings)[0].action, "hold");
    await assert.rejects(
      checkpointStored(request, f.history, f.settings, restarted),
      /existing_checkpoint_requires_external_reconciliation/,
    );
    await assert.rejects(validateStoredInputs(prepared, f.settings, restarted), /changed_storage_reprepare/);
    // Simulate the other possible external outcome: the provider created a record
    // but its response was lost. Existence alone cannot clear the checkpoint.
    const withRecord = await prepareStored(f.input([f.paper]), f.settings, restarted);
    assert.equal(withRecord.candidates[0].status, "reconcile_before_write");
    const readback = path.join(f.root, "exact-readback.json");
    write(readback, f.paper);
    const saved = {
      ...f.event,
      event_id: "verified-save",
      status: "saved",
      resolves: [f.event.event_id],
      record_id: f.paper.id,
      library_id: f.paper.collection_id,
      intake_tag: "reading-list",
      pending_files: [{ name: "primary.pdf", reason: "unavailable in synthetic fixture" }],
    };
    const elsewhere = path.join(f.root, "other-library.json");
    write(elsewhere, { ...f.paper, collection_id: "other-library" });
    await assert.rejects(
      checkpointStored(
        {
          event: { ...saved, library_id: "other-library" },
          evidence_path: elsewhere,
          storage_binding: withRecord.storage_binding,
        },
        f.history,
        f.settings,
        restarted,
      ),
      /invalid_resolution_target/,
    );
    const resolved = await checkpointStored(
      { event: saved, evidence_path: readback, storage_binding: withRecord.storage_binding },
      f.history,
      f.settings,
      restarted,
    );
    assert.equal(resolved.event.status, "saved");
    for (const papers of [[], [{ ...f.paper, list_ids: [] }]]) {
      const repeated = await prepareStored(f.input(papers), f.settings, f.freshStore(globalThis.fetch));
      assert.equal(repeated.candidates[0].status, "previously_saved");
      assert.equal(plan(repeated, f.settings)[0].action, "hold");
      assert.equal(repeated.candidates[0].pending_file_tasks[0].record_id, f.paper.id);
    }
    const snapshot = await restarted.snapshot();
    assert.equal(snapshot.intake_events.length, 2);
    assert.deepEqual(
      JSON.parse(snapshot.evidence.find((e) => e.sha256 === resolved.event.evidence_sha256).content),
      f.paper,
    );
    assert.deepEqual(fs.readdirSync(f.history), [], "No fallback or mirror file writes");
  },
);

test(
  "lost checkpoint acknowledgement permits one dispatch while restart replay and profile races fail closed",
  pocketbase,
  async (t) => {
    const f = await fixture(t);
    let appendCalls = 0,
      externalDispatches = 0;
    const lossy = f.freshStore(async (url, options) => {
      const response = await fetch(url, options);
      if (url.pathname.endsWith("/append")) {
        appendCalls++;
        assert.equal(response.status, 200);
        await response.arrayBuffer();
        throw new Error("synthetic_lost_ack");
      }
      return response;
    });
    const before = await f.store.snapshot();
    const request = {
      ...(await selected(f, f.event)),
      event: f.event,
      evidence_path: f.preview,
      storage_binding: snapshotBinding(before),
    };
    await checkpointStored(request, f.history, f.settings, lossy);
    externalDispatches++;
    await assert.rejects(
      checkpointStored(request, f.history, f.settings, f.freshStore(globalThis.fetch)),
      /existing_checkpoint_requires_external_reconciliation/,
    );
    assert.equal(appendCalls, 1);
    assert.equal(externalDispatches, 1);
    const prior = await f.store.snapshot();
    const raceEvent = {
      ...f.event,
      event_id: "profile-race",
      title: "Different synthetic reasoning candidate",
      keys: ["doi:10.5555/profile-race"],
    };
    const racePreview = path.join(f.root, "race-preview.json");
    const raceProof = JSON.parse(fs.readFileSync(f.preview));
    raceProof.candidates[0].doi = "10.5555/profile-race";
    write(racePreview, raceProof);
    const racing = f.freshStore(async (url, options) => {
      const response = await fetch(url, options);
      if (url.pathname.endsWith("/append")) {
        assert.equal(response.status, 200);
        const head = await f.store.snapshot();
        const profile = JSON.parse(head.profile.content);
        profile.feedback.push({
          doi: "10.5555/profile-race",
          verdict: "not-interested",
          basis: "synthetic explicit user change",
        });
        const content = JSON.stringify(profile, null, 2) + "\n";
        await f.store.updateProfile({ path: f.profilePath, content, sha256: digest(content) }, head.head);
      }
      return response;
    });
    await assert.rejects(
      checkpointStored(
        {
          ...(await selected(f, raceEvent)),
          event: raceEvent,
          evidence_path: racePreview,
          storage_binding: snapshotBinding(prior),
        },
        f.history,
        f.settings,
        racing,
      ),
      /durable_profile_changed_reconcile_before_dispatch/,
    );
    assert.equal(externalDispatches, 1, "No dispatch after changed user preferences");
    const after = await f.store.snapshot();
    assert.equal(after.intake_events.length, 2, "Durable race checkpoint remains for reconciliation");
    assert.equal(JSON.parse(after.profile.content).feedback[0].verdict, "not-interested");
  },
);

test(
  "overlapping same-paper runs permit one checkpoint and invalid saved readbacks cannot clear its block",
  pocketbase,
  async (t) => {
    const f = await fixture(t);
    const binding = snapshotBinding(await f.store.snapshot());
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const requests = await Promise.all(
      ["run-a", "run-b"].map(async (id) => {
        const event = { ...f.event, event_id: id, run_id: id };
        return { ...(await selected(f, event)), event };
      }),
    );
    const contenders = requests.map((request) =>
      gate.then(() =>
        checkpointStored(
          {
            ...request,
            evidence_path: f.preview,
            storage_binding: binding,
          },
          f.history,
          f.settings,
          f.freshStore(globalThis.fetch),
        ),
      ),
    );
    release();
    const results = await Promise.allSettled(contenders);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    const failed = results.find((result) => result.status === "rejected");
    assert.match(failed.reason.message, /stale_storage_reprepare|pocketbase_http_409|intake_identity_conflict/);
    const current = await f.store.snapshot();
    assert.equal(current.intake_events.length, 1);
    const unresolved = JSON.parse(current.intake_events[0].content);
    const saved = {
      ...unresolved,
      event_id: "invalid-resolution",
      status: "saved",
      resolves: [unresolved.event_id],
      record_id: f.paper.id,
      library_id: f.paper.collection_id,
      intake_tag: "reading-list",
    };
    const invalid = [
      { ...f.paper, id: "different-record" },
      { ...f.paper, collection_id: "different-library" },
      { ...f.paper, user_data: { tags: [] } },
      { ...f.paper, deleted: true },
      { ...f.paper, ext_ids: { doi: "10.5555/different" } },
      { ...f.paper, files: undefined },
    ];
    for (const [index, paper] of invalid.entries()) {
      const evidence = path.join(f.root, `invalid-readback-${index}.json`);
      write(evidence, paper);
      await assert.rejects(
        checkpointStored(
          { event: saved, evidence_path: evidence, storage_binding: snapshotBinding(current) },
          f.history,
          f.settings,
          f.store,
        ),
        /saved_readback_mismatch|saved_readback_tag_mismatch|missing_file_inventory/,
      );
      assert.deepEqual(await f.store.snapshot(), current, "Invalid readback cannot advance history or leak evidence");
    }
    const repeated = await prepareStored(f.input([f.paper]), f.settings, f.store);
    assert.equal(repeated.candidates[0].status, "reconcile_before_write");
    assert.equal(plan(repeated, f.settings)[0].action, "hold");
  },
);

async function continuationFixture(t) {
  const f = await fixture(t);
  const paper = { ...f.paper, user_data: { tags: ["keep-user-tag"], unread: true } };
  const tagged = { ...paper, user_data: { ...paper.user_data, tags: ["keep-user-tag", "reading-list"] } };
  const planToken = "00000000-0000-4000-8000-000000000001";
  const importPreview = {
    planToken,
    libraryId: paper.collection_id,
    complete: true,
    candidates: [{ doi: paper.ext_ids.doi, existingPaperIds: [], uncertain: false }],
  };
  const proofPath = path.join(f.root, "import-preview.json");
  write(proofPath, importPreview);
  let binding = snapshotBinding(await f.store.snapshot());
  const imported = await checkpointStored(
    { ...(await selected(f, f.event)), event: f.event, evidence_path: proofPath, storage_binding: binding },
    f.history,
    f.settings,
    f.store,
  );
  binding = imported.storage_binding;
  const rootRow = (await f.store.snapshot()).intake_events.find((row) => row.event_id === f.event.event_id);
  const tagPreview = {
    planToken,
    libraryId: paper.collection_id,
    action: { kind: "add-tags", paperId: paper.id, tags: ["reading-list"] },
    before: { lists: null, papers: [paper] },
    expected: { lists: null, papers: [tagged] },
  };
  const tagProof = {
    preview: tagPreview,
    prior_receipt: {
      libraryId: paper.collection_id,
      outcomes: [{ doi: paper.ext_ids.doi, status: "imported", paperIds: [paper.id] }],
    },
    paper,
  };
  const makeEvent = (parent, operation, eventId, resolves) => ({
    ...f.event,
    schema_version: 2,
    event_id: eventId,
    status: operation === "complete_save" ? "saved" : "outcome_unknown",
    operation,
    record_id: paper.id,
    library_id: paper.collection_id,
    continuation: { event_id: parent.event_id, event_sha256: parent.sha256 },
    resolves,
    ...(operation === "complete_save" ? { intake_tag: "reading-list" } : {}),
  });
  const tagEvent = makeEvent(rootRow, "add_intake_tag", "tag-after-import", []);
  const tagPath = path.join(f.root, "tag-continuation.json");
  write(tagPath, tagProof);
  const tagReceipt = {
    status: "verified",
    libraryId: paper.collection_id,
    action: tagPreview.action,
    before: tagPreview.before,
    expected: tagPreview.expected,
    after: { lists: null, papers: [tagged] },
    paperOutcomes: [{ paperId: paper.id, status: "verified" }],
  };
  return { ...f, paper, tagged, rootRow, tagEvent, tagPath, tagProof, tagPreview, tagReceipt, makeEvent, binding };
}

test(
  "real database supports verified import, tag, pending attachment resume and complete save after restart",
  pocketbase,
  async (t) => {
    const f = await continuationFixture(t);
    const tag = await checkpointStored(
      { event: f.tagEvent, evidence_path: f.tagPath, storage_binding: f.binding },
      f.history,
      f.settings,
      f.store,
    );
    const restarted = f.freshStore(globalThis.fetch);
    const afterTag = await restarted.snapshot();
    assert.equal(
      (await prepareStored(f.input([f.tagged]), f.settings, restarted)).candidates[0].status,
      "reconcile_before_write",
    );
    const tagRow = afterTag.intake_events.find((row) => row.event_id === f.tagEvent.event_id);
    const preview = {
      planToken: "00000000-0000-4000-8000-000000000002",
      input: {
        libraryId: f.paper.collection_id,
        paperId: f.paper.id,
        primaryPolicy: "require-missing",
        role: "primary",
        mediaType: "pdf",
        version: "preprint",
        identity: { doi: f.paper.ext_ids.doi, confirmed: true },
      },
      local: { sha256: "a".repeat(64), bytes: 100 },
      blockedReason: null,
    };
    const attachEvent = f.makeEvent(tagRow, "attach_document", "attach-pdf", []),
      attachPath = path.join(f.root, "attach-proof.json");
    write(attachPath, { preview, prior_receipt: f.tagReceipt, paper: f.tagged });
    const attachment = await checkpointStored(
      { event: attachEvent, evidence_path: attachPath, storage_binding: tag.storage_binding },
      f.history,
      f.settings,
      restarted,
    );
    const pending = {
      planToken: preview.planToken,
      libraryId: f.paper.collection_id,
      paperId: f.paper.id,
      doi: f.paper.ext_ids.doi,
      sha256: preview.local.sha256,
      bytes: 100,
      role: "primary",
      version: "preprint",
      status: "pending",
      stage: "pending",
      downloadEquivalent: false,
      uploadId: "known-upload",
      verifiedDescriptors: null,
      verifiedPrimaryHash: null,
    };
    const attachRow = (await restarted.snapshot()).intake_events.find((row) => row.event_id === attachEvent.event_id);
    const resumeEvent = f.makeEvent(attachRow, "resume_attachment", "resume-pdf", []),
      resumePath = path.join(f.root, "resume-proof.json");
    write(resumePath, { preview, prior_receipt: pending, paper: f.tagged });
    const resumed = await checkpointStored(
      { event: resumeEvent, evidence_path: resumePath, storage_binding: attachment.storage_binding },
      f.history,
      f.settings,
      restarted,
    );
    const complete = {
      ...f.tagged,
      files: [{ sha256: preview.local.sha256, size: 100, type: "article" }],
      primary_file_hash: preview.local.sha256,
    };
    const verified = {
      ...pending,
      status: "verified",
      stage: "finished",
      downloadEquivalent: true,
      verifiedDescriptors: complete.files,
      verifiedPrimaryHash: complete.primary_file_hash,
    };
    const resumeRow = (await restarted.snapshot()).intake_events.find((row) => row.event_id === resumeEvent.event_id);
    const savedEvent = f.makeEvent(resumeRow, "complete_save", "save-complete", [
      f.event.event_id,
      tag.event.event_id,
      attachment.event.event_id,
      resumed.event.event_id,
    ]);
    const savedPath = path.join(f.root, "complete-proof.json");
    write(savedPath, { preview, prior_receipt: verified, paper: complete });
    const saved = await checkpointStored(
      { event: savedEvent, evidence_path: savedPath, storage_binding: resumed.storage_binding },
      f.history,
      f.settings,
      restarted,
    );
    assert.equal(saved.event.status, "saved");
    for (const papers of [[complete], []])
      assert.equal(
        (await prepareStored(f.input(papers), f.settings, f.freshStore(globalThis.fetch))).candidates[0].status,
        "previously_saved",
      );
    assert.equal((await restarted.snapshot()).intake_events.length, 5);
    assert.equal((await f.exportStopped()).resolved_uncertain_count, 4);
    assert.deepEqual(fs.readdirSync(f.history), []);
  },
);

test(
  "continuation acknowledgement loss reconciles once, and direct API cannot fork the consumed import",
  pocketbase,
  async (t) => {
    const f = await continuationFixture(t);
    let appends = 0;
    const lossy = f.freshStore(async (url, options) => {
      const response = await fetch(url, options);
      if (url.pathname.endsWith("/append")) {
        appends++;
        assert.equal(response.status, 200);
        await response.arrayBuffer();
        throw new Error("lost_ack");
      }
      return response;
    });
    const request = { event: f.tagEvent, evidence_path: f.tagPath, storage_binding: f.binding };
    const accepted = await checkpointStored(request, f.history, f.settings, lossy);
    assert.equal(appends, 1);
    assert.equal(accepted.event.operation, "add_intake_tag");
    await assert.rejects(
      checkpointStored(request, f.history, f.settings, f.freshStore(globalThis.fetch)),
      /existing_checkpoint_requires_external_reconciliation/,
    );
    const current = await f.store.snapshot();
    const auth = await fetch(new URL("/api/collections/discovery_workflows/auth-with-password", f.config.base_url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(f.login),
    });
    assert.equal(auth.status, 200);
    const session = await auth.json();
    const proof = evidenceRow(f.tagPath),
      fork = { ...f.tagEvent, event_id: "competing-tag", evidence_path: proof.path, evidence_sha256: proof.sha256 };
    const bundle = {
      schema_version: 1,
      evidence: [proof],
      intake_events: [eventRow(fork, f.history, "intake")],
      download_events: [],
      expected_history_version: current.head.history_version,
      expected_profile_version: current.head.version,
    };
    const response = await fetch(new URL("/api/readcube/workflow/append", f.config.base_url), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: session.token },
      body: JSON.stringify(bundle),
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, "continuation_fork_conflict");
    assert.deepEqual(await f.store.snapshot(), current);
  },
);

test("two concurrent continuations of a verified import permit only one durable claim", pocketbase, async (t) => {
  const f = await continuationFixture(t);
  const attempts = ["tag-one", "tag-two"].map((event_id) =>
    checkpointStored(
      { event: { ...f.tagEvent, event_id }, evidence_path: f.tagPath, storage_binding: f.binding },
      f.history,
      f.settings,
      f.freshStore(globalThis.fetch),
    ),
  );
  const results = await Promise.allSettled(attempts);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.match(
    results.find((result) => result.status === "rejected").reason.message,
    /fork_conflict|stale_storage_reprepare|pocketbase_http_409/,
  );
  assert.equal((await f.store.snapshot()).intake_events.length, 2);
});
