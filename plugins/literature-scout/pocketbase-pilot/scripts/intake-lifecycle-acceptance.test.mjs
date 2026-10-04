import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

// Real disposable PocketBase + installed coordinator modules. The external
// provider boundary is deliberately simulated; no production service is used.
const pilot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binary = process.env.READCUBE_TEST_POCKETBASE_BINARY;
const source = process.env.READCUBE_TEST_COORDINATOR_DIRECTORY;
assert.ok(typeof binary === 'string' && path.isAbsolute(binary), 'Explicit test PocketBase binary required');
assert.ok(typeof source === 'string' && path.isAbsolute(source), 'Explicit coordinator directory required');
const { PocketBaseStore, snapshotBinding } = await import(pathToFileURL(path.join(source, 'pocketbase-store.mjs')));
const { prepareStored, checkpointStored, validateStoredInputs, plan } = await import(pathToFileURL(path.join(source, 'intake-workflow.mjs')));
const digest = value => createHash('sha256').update(value).digest('hex');
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readcube-intake-lifecycle-'));
  fs.chmodSync(root, 0o700);
  const data = path.join(root, 'data'), migrations = path.join(root, 'migrations'), history = path.join(root, 'history');
  for (const directory of [data, migrations, history]) fs.mkdirSync(directory, { mode: 0o700 });
  const profilePath = path.join(root, 'profile.json');
  const profile = { schema_version: 1, feedback: [], themes: [{ id: 'reasoning', basis: 'inferred', terms: ['reasoning'] }] };
  write(profilePath, profile);
  const content = fs.readFileSync(profilePath, 'utf8');
  const manifest = path.join(root, 'manifest.json');
  write(manifest, { schema_version: 1, profile: { path: profilePath, content, sha256: digest(content) }, evidence: [], intake_events: [], download_events: [] });
  for (const name of ['1700000000_create_pilot_collections.js', '1700000001_import_manifest.js', '1700000005_create_workflow_access.js']) {
    fs.copyFileSync(path.join(pilot, 'pb_migrations', name), path.join(migrations, name), fs.constants.COPYFILE_EXCL);
  }
  const login = { identity: 'lifecycle@example.test', password: randomBytes(32).toString('hex') };
  fs.writeFileSync(path.join(migrations, '1700000006_fixture_account.js'), `migrate(app => {
    const r = new Record(app.findCollectionByNameOrId('discovery_workflows'));
    r.set('email', ${JSON.stringify(login.identity)}); r.set('password', ${JSON.stringify(login.password)});
    r.set('active', true); app.save(r);
  });`, { flag: 'wx', mode: 0o600 });
  const hooks = path.join(pilot, 'pb_hooks');
  const migrated = spawnSync(binary, ['migrate', 'up', `--dir=${data}`, `--migrationsDir=${migrations}`, `--hooksDir=${hooks}`, '--automigrate=0'], { encoding: 'utf8', env: { PATH: process.env.PATH, READCUBE_PILOT_MANIFEST: manifest } });
  assert.ifError(migrated.error); assert.equal(migrated.status, 0, migrated.stderr);
  const reservation = net.createServer(); reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening');
  const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
  const server = spawn(binary, ['serve', `--http=127.0.0.1:${port}`, `--dir=${data}`, `--migrationsDir=${migrations}`, `--hooksDir=${hooks}`, '--automigrate=0', '--hooksWatch=0'], { env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(server, 'close');
  t.after(async () => { if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM'); await closed; fs.rmSync(root, { recursive: true }); });
  await new Promise((resolve, reject) => {
    let output = '';
    const consume = bytes => { output += bytes.toString(); if (output.includes('Server started at')) resolve(); };
    server.stdout.on('data', consume); server.stderr.on('data', consume); server.once('error', reject);
    server.once('close', code => reject(new Error(`fixture_start_failed:${code}:${output}`)));
  });
  const config = { backend: 'pocketbase', base_url: `http://127.0.0.1:${port}`, auth_collection: 'discovery_workflows', onepassword_vault_id: 'fixture', onepassword_item_id: 'fixture', identity_field: 'username', password_field: 'password' };
  const settings = { discovery: { lookback_months: 24 }, workflow_state: { storage: config }, intake: { import_relevant_open_access_on_requested_run: true, attach_available_open_access_documents: true, non_open_access_mode: 'bibliographic_only_no_purchase' }, acquisition: { allow_paid_acquisition: false, require_purchase_confirmation: true } };
  const freshStore = fetcher => new PocketBaseStore({ config, credentials: async () => login, fetch: fetcher });
  const store = freshStore(globalThis.fetch);
  const batch = path.join(root, 'batch.json');
  write(batch, { source_runs: [{ source: 'synthetic', status: 'ok' }], candidates: [{ source: 'synthetic', title: 'Synthetic reasoning lifecycle', doi: '10.5555/lifecycle', abstract: 'reasoning' }] });
  let sequence = 0;
  const input = papers => {
    const library = path.join(root, `library-${sequence++}.json`);
    write(library, { complete: true, observationTime: '2026-10-04T00:00:00Z', papers });
    return { profile: profilePath, history, library, batches: [batch], start: '2024-10-04', end: '2026-10-04', run_id: 'synthetic-lifecycle' };
  };
  const preview = path.join(root, 'preview.json'); write(preview, { synthetic: true, approved_record: 'synthetic-record' });
  const event = { schema_version: 1, event_id: 'before-dispatch', run_id: 'synthetic-lifecycle', title: 'Synthetic reasoning lifecycle', keys: ['doi:10.5555/lifecycle'], status: 'outcome_unknown', resolves: [], pending_files: [] };
  const paper = { id: 'synthetic-record', collection_id: 'synthetic-library', deleted: false, ext_ids: { doi: '10.5555/lifecycle' }, article: { title: event.title }, list_ids: ['synthetic-intake'], files: [], tags: ['keep-user-tag'], rating: 4, notes: 'preserve user notes' };
  return { root, history, profilePath, config, login, settings, store, freshStore, input, preview, event, paper };
}

test('real database checkpoint survives SIGKILL and prevents dispatch replay until exact save reconciliation', async t => {
  const f = await fixture(t);
  const prepared = await prepareStored(f.input([]), f.settings, f.store);
  prepared.candidates[0].review = { decision: 'select', reason: 'synthetic lifecycle acceptance only', identity_verified: true, related_versions_checked: true, first_publication_date: '2026-09-01', date_source: 'https://example.test/date', access: 'open_access', access_source: 'https://example.test/paper' };
  assert.equal(plan(prepared, f.settings)[0].action, 'guarded_save_with_documents');
  const request = { event: f.event, evidence_path: f.preview, storage_binding: prepared.storage_binding };
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { PocketBaseStore } from ${JSON.stringify(pathToFileURL(path.join(source, 'pocketbase-store.mjs')).href)};
    import { checkpointStored } from ${JSON.stringify(pathToFileURL(path.join(source, 'intake-workflow.mjs')).href)};
    process.on('message', async input => {
      try {
        const store = new PocketBaseStore({ config: input.config, credentials: async () => input.login, fetch: globalThis.fetch });
        const result = await checkpointStored(input.request, input.history, input.settings, store);
        process.send({ checkpoint: result });
      } catch (error) { process.send({ error: error.message }); }
    });
  `], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  const closed = once(child, 'close');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed; });
  const message = once(child, 'message');
  child.send({ config: f.config, login: f.login, request, history: f.history, settings: f.settings });
  const [result] = await message; assert.equal(result.error, undefined);
  // Kill a real worker after durable checkpoint publication, before dispatch.
  child.kill('SIGKILL'); const [, signal] = await closed; assert.equal(signal, 'SIGKILL');
  const restarted = f.freshStore(globalThis.fetch);
  const beforeDispatch = await prepareStored(f.input([]), f.settings, restarted);
  assert.equal(beforeDispatch.candidates[0].status, 'reconcile_before_write');
  assert.equal(plan(beforeDispatch, f.settings)[0].action, 'hold');
  await assert.rejects(checkpointStored(request, f.history, f.settings, restarted), /existing_checkpoint_requires_external_reconciliation/);
  await assert.rejects(validateStoredInputs(prepared, f.settings, restarted), /changed_storage_reprepare/);
  // Simulate the other possible external outcome: the provider created a record
  // but its response was lost. Existence alone cannot clear the checkpoint.
  const withRecord = await prepareStored(f.input([f.paper]), f.settings, restarted);
  assert.equal(withRecord.candidates[0].status, 'reconcile_before_write');
  const readback = path.join(f.root, 'exact-readback.json'); write(readback, f.paper);
  const saved = { ...f.event, event_id: 'verified-save', status: 'saved', resolves: [f.event.event_id], record_id: f.paper.id, library_id: f.paper.collection_id, intake_list_id: 'synthetic-intake', pending_files: [{ name: 'primary.pdf', reason: 'unavailable in synthetic fixture' }] };
  const resolved = await checkpointStored({ event: saved, evidence_path: readback, storage_binding: withRecord.storage_binding }, f.history, f.settings, restarted);
  assert.equal(resolved.event.status, 'saved');
  for (const papers of [[], [{ ...f.paper, list_ids: [] }]]) {
    const repeated = await prepareStored(f.input(papers), f.settings, f.freshStore(globalThis.fetch));
    assert.equal(repeated.candidates[0].status, 'previously_saved');
    assert.equal(plan(repeated, f.settings)[0].action, 'hold');
    assert.equal(repeated.candidates[0].pending_file_tasks[0].record_id, f.paper.id);
  }
  const snapshot = await restarted.snapshot();
  assert.equal(snapshot.intake_events.length, 2);
  assert.deepEqual(JSON.parse(snapshot.evidence.find(e => e.sha256 === resolved.event.evidence_sha256).content), f.paper);
  assert.deepEqual(fs.readdirSync(f.history), [], 'No fallback or mirror file writes');
});

test('lost checkpoint acknowledgement permits one dispatch while restart replay and profile races fail closed', async t => {
  const f = await fixture(t);
  let appendCalls = 0, externalDispatches = 0;
  const lossy = f.freshStore(async (url, options) => {
    const response = await fetch(url, options);
    if (url.pathname.endsWith('/append')) { appendCalls++; assert.equal(response.status, 200); await response.arrayBuffer(); throw new Error('synthetic_lost_ack'); }
    return response;
  });
  const before = await f.store.snapshot();
  const request = { event: f.event, evidence_path: f.preview, storage_binding: snapshotBinding(before) };
  await checkpointStored(request, f.history, f.settings, lossy); externalDispatches++;
  await assert.rejects(checkpointStored(request, f.history, f.settings, f.freshStore(globalThis.fetch)), /existing_checkpoint_requires_external_reconciliation/);
  assert.equal(appendCalls, 1); assert.equal(externalDispatches, 1);
  const prior = await f.store.snapshot();
  const raceEvent = { ...f.event, event_id: 'profile-race', title: 'Different synthetic reasoning candidate', keys: ['doi:10.5555/profile-race'] };
  const racing = f.freshStore(async (url, options) => {
    const response = await fetch(url, options);
    if (url.pathname.endsWith('/append')) {
      assert.equal(response.status, 200);
      const head = await f.store.snapshot();
      const profile = JSON.parse(head.profile.content); profile.feedback.push({ doi: '10.5555/profile-race', verdict: 'not-interested', basis: 'synthetic explicit user change' });
      const content = JSON.stringify(profile, null, 2) + '\n';
      await f.store.updateProfile({ path: f.profilePath, content, sha256: digest(content) }, head.head);
    }
    return response;
  });
  await assert.rejects(checkpointStored({ event: raceEvent, evidence_path: f.preview, storage_binding: snapshotBinding(prior) }, f.history, f.settings, racing), /durable_profile_changed_reconcile_before_dispatch/);
  assert.equal(externalDispatches, 1, 'No dispatch after changed user preferences');
  const after = await f.store.snapshot();
  assert.equal(after.intake_events.length, 2, 'Durable race checkpoint remains for reconciliation');
  assert.equal(JSON.parse(after.profile.content).feedback[0].verdict, 'not-interested');
});

test('overlapping same-paper runs permit one checkpoint and invalid saved readbacks cannot clear its block', async t => {
  const f = await fixture(t);
  const binding = snapshotBinding(await f.store.snapshot());
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const contenders = ['run-a', 'run-b'].map(id => gate.then(() => checkpointStored({
    event: { ...f.event, event_id: id, run_id: id }, evidence_path: f.preview, storage_binding: binding,
  }, f.history, f.settings, f.freshStore(globalThis.fetch))));
  release();
  const results = await Promise.allSettled(contenders);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const failed = results.find(result => result.status === 'rejected');
  assert.match(failed.reason.message, /stale_storage_reprepare|pocketbase_http_409/);
  const current = await f.store.snapshot();
  assert.equal(current.intake_events.length, 1);
  const unresolved = JSON.parse(current.intake_events[0].content);
  const saved = { ...unresolved, event_id: 'invalid-resolution', status: 'saved', resolves: [unresolved.event_id], record_id: f.paper.id, library_id: f.paper.collection_id, intake_list_id: 'synthetic-intake' };
  const invalid = [
    { ...f.paper, id: 'different-record' },
    { ...f.paper, collection_id: 'different-library' },
    { ...f.paper, list_ids: [] },
    { ...f.paper, deleted: true },
    { ...f.paper, ext_ids: { doi: '10.5555/different' } },
    { ...f.paper, files: undefined },
  ];
  for (const [index, paper] of invalid.entries()) {
    const evidence = path.join(f.root, `invalid-readback-${index}.json`); write(evidence, paper);
    await assert.rejects(checkpointStored({ event: saved, evidence_path: evidence, storage_binding: snapshotBinding(current) }, f.history, f.settings, f.store), /saved_readback_mismatch|missing_file_inventory/);
    assert.deepEqual(await f.store.snapshot(), current, 'Invalid readback cannot advance history or leak evidence');
  }
  const repeated = await prepareStored(f.input([f.paper]), f.settings, f.store);
  assert.equal(repeated.candidates[0].status, 'reconcile_before_write');
  assert.equal(plan(repeated, f.settings)[0].action, 'hold');
});
