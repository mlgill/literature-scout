import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { validateRequest } from './request.mjs';
import { validateEvidence, briefStatus } from './evidence.mjs';
import { buildBrief, writeBrief } from './render.mjs';
import { canonicalJson } from './contract.mjs';

const requestFixture = JSON.parse(await readFile(new URL('../assets/example-request.json', import.meta.url), 'utf8'));
const evidenceFixture = JSON.parse(await readFile(new URL('../assets/example-evidence.json', import.meta.url), 'utf8'));
const fixtures = () => ({ request: structuredClone(requestFixture), evidence: structuredClone(evidenceFixture) });
const receipt = () => ({ method: 'Synthetic readback', reference: '/private/synthetic-receipt.json', checkedAt: '2026-01-15T12:00:00Z' });
const verified = () => ({ status: 'verified', detail: null, verification: receipt(), cost: null });

test('fixture validates without mutation and keeps partial access visible', () => {
  const { request, evidence } = fixtures();
  const original = canonicalJson({ request, evidence });
  assert.equal(validateRequest(request), request);
  assert.equal(validateEvidence(request, evidence), evidence);
  assert.equal(briefStatus(evidence), 'partial');
  assert.equal(canonicalJson({ request, evidence }), original);
});

test('records, list, smart-list and explicit all/any tag selections are representable', () => {
  for (const selection of [
    { type: 'records', recordIds: ['a'] }, { type: 'list', id: 'ordinary-list' },
    { type: 'smart-list', id: 'smart-list' }, { type: 'tags', tags: ['a', 'b'], match: 'all' },
    { type: 'tags', tags: ['a', 'b'], match: 'any' },
  ]) {
    const { request } = fixtures();
    request.selection = selection;
    validateRequest(request);
  }
  const { request } = fixtures();
  request.sourceMode = 'new'; request.selection = { type: 'none' }; request.libraryId = null;
  validateRequest(request);
});

test('resolved requests reject missing fields, ambiguity, invalid scope and unsupported writes', async t => {
  const cases = [
    ['missing reading policy', r => delete r.readingList, /required/],
    ['unknown option', r => { r.magic = true; }, /unknown field/],
    ['missing library scope', r => { r.libraryId = null; }, /library/],
    ['missing tag semantics', r => { r.selection = { type: 'tags', tags: ['a'] }; }, /required/],
    ['duplicate records', r => { r.selection.recordIds.push(r.selection.recordIds[0]); }, /duplicate/],
    ['none with existing', r => { r.selection = { type: 'none' }; }, /selection/],
    ['discovery with selected records', r => { r.sourceMode = 'new'; }, /new-only/],
    ['existing import', r => { r.sourceMode = 'existing'; r.importNew = true; }, /existing-only/],
    ['reading marker without imports', r => { r.readingList = { action: 'add', tag: 'reading-list' }; }, /requires importNew/],
    ['empty resolved question', r => { r.question = ' '; }, /nonempty/],
    ['reversed dates', r => { r.scope.dateFrom = '2025-02-01'; r.scope.dateTo = '2025-01-01'; }, /dateFrom/],
    ['nonexistent date', r => { r.scope.dateFrom = '2025-02-30'; }, /real YYYY/],
    ['implicit boolean', r => { r.attachPdf = 'false'; }, /boolean/],
    ['zero cap', r => { r.maxPapers = 0; }, /positive/],
    ['control character', r => { r.question = 'A\u0000B'; }, /control/],
  ];
  for (const [name, mutate, error] of cases) await t.test(name, () => {
    const { request } = fixtures(); mutate(request);
    assert.throws(() => validateRequest(request), error);
  });
});

test('purchase permission is explicit and optional bounds remain null', () => {
  const { request } = fixtures();
  request.purchasing = { mode: 'authorized', authorization: 'User authorized quoted acquisition for selected records', currency: null, maxPerArticle: null, maxTotal: null, maxArticles: null };
  validateRequest(request);
  request.purchasing.maxTotal = 20;
  assert.throws(() => validateRequest(request), /currency/);
  request.purchasing.currency = 'USD';
  validateRequest(request);
  request.purchasing.authorization = null;
  assert.throws(() => validateRequest(request), /nonempty/);
});

test('evidence rejects unresolved references and misleading source coverage', async t => {
  const cases = [
    ['wrong request', e => { e.requestId = 'other'; }, /requestId/],
    ['duplicate paper', e => { e.papers.push(structuredClone(e.papers[0])); }, /duplicate id/],
    ['duplicate observation', e => { e.papers[0].observations.push(structuredClone(e.papers[0].observations[0])); }, /duplicate id/],
    ['dangling paper', e => { e.claims[0].citations[0].paperId = 'missing'; }, /dangling paper/],
    ['dangling observation', e => { e.claims[0].citations[0].observationIds = ['missing']; }, /dangling observation/],
    ['dangling location', e => { e.papers[0].observations[0].locationIds = ['missing']; }, /dangling location/],
    ['uncited claim', e => { e.claims[0].citations = []; }, /nonempty array/],
    ['missing boundary', e => { e.claims[0].boundary = ''; }, /nonempty/],
    ['unsupported metadata interpretation', e => { e.papers[0].sourceCoverage.level = 'metadata-only'; }, /cannot support/],
    ['abstract without limitation', e => { e.papers[1].limitations = []; }, /explicit limitation/],
    ['empty inspected text', e => { e.papers[0].observations = []; }, /located observation/],
    ['unselected record', e => { e.papers[0].recordId = 'other-record'; }, /outside selected/],
    ['zero-based PDF page', e => { e.papers[0].locations[0].physicalPage = 0; }, /positive/],
    ['invalid source hash', e => { e.papers[0].sourceCoverage.sourceFingerprint = { kind: 'sha256', value: 'not-a-hash' }; }, /SHA-256/],
    ['invalid UTC time', e => { e.preparedAt = '2025-01-01T24:00:00Z'; }, /normalize/],
    ['unknown field', e => { e.papers[0].hidden = 'field'; }, /unknown field/],
    ['missing snapshot', e => { e.coverage.library.snapshot = null; }, /snapshot/],
    ['missing screened identity', e => { e.coverage.library.recordIds = []; }, /every screened/],
    ['partial called complete', e => { e.coverage.discovery.status = 'complete'; }, /complete coverage/],
    ['screening exceeds matches', e => { e.coverage.library.matchedCount = 0; }, /screenedCount/],
    ['included exceeds screening', e => { e.coverage.discovery.screenedCount = 0; }, /included papers/],
  ];
  for (const [name, mutate, error] of cases) await t.test(name, () => {
    const { request, evidence } = fixtures(); mutate(evidence);
    assert.throws(() => validateEvidence(request, evidence), error);
  });
});

test('unsafe URLs are rejected in every link-bearing field', () => {
  for (const value of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', '//evil.example/a', 'file:///private/data', 'https://user:secret@example.org', 'https://example.org/\na', 'https:\\example.org']) {
    for (const field of ['sourceUrl', 'pdfUrl', 'location', 'fingerprint']) {
      const { request, evidence } = fixtures();
      if (field === 'location') evidence.papers[0].locations[0].url = value;
      else if (field === 'fingerprint') evidence.papers[0].sourceCoverage.sourceFingerprint = { kind: 'version-url', value };
      else evidence.papers[0][field] = value;
      assert.throws(() => validateEvidence(request, evidence), /URL|HTTPS|HTTP/);
    }
  }
});

test('verification and acquisition status cannot be invented from a requested action', () => {
  const { request, evidence } = fixtures();
  request.attachPdf = true;
  // A new discovery is eligible for an attachment only when saving it is authorized.
  request.importNew = true;
  evidence.papers[1].outcomes.import = { status: 'pending', detail: null, verification: null, cost: null };
  assert.throws(() => validateEvidence(request, evidence), /requested operation/);
  for (const paper of evidence.papers) paper.outcomes.pdfAttachment = { status: 'pending', detail: null, verification: null, cost: null };
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), 'partial');
  evidence.papers[0].outcomes.pdfAttachment.status = 'verified';
  assert.throws(() => validateEvidence(request, evidence), /verification/);
  evidence.papers[0].outcomes.pdfAttachment.verification = receipt();
  validateEvidence(request, evidence);
  evidence.papers[1].outcomes.pdfAttachment = verified();
  assert.throws(() => validateEvidence(request, evidence), /recordId/);
});

test('both-mode library writes apply to saved records while no-import discoveries remain untouched', () => {
  const { request, evidence } = fixtures();
  request.tagsToAdd = ['synthetic-topic'];
  request.destinationList = { id: 'synthetic-destination' };
  request.attachPdf = true;
  for (const operation of ['tags', 'destinationList', 'pdfAttachment']) evidence.papers[0].outcomes[operation] = verified();
  evidence.coverage.discovery.status = 'complete'; evidence.coverage.discovery.matchedCount = 1;
  evidence.papers[1].sourceCoverage.level = 'full-text';
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), 'complete');
  assert.equal(request.importNew, false);
  for (const operation of ['import', 'tags', 'destinationList', 'pdfAttachment', 'readingList']) {
    assert.equal(evidence.papers[1].outcomes[operation].status, 'not-requested');
    const altered = structuredClone(evidence);
    altered.papers[1].outcomes[operation] = { status: 'pending', detail: null, verification: null, cost: null };
    assert.throws(() => validateEvidence(request, altered), /outside the resolved request/);
  }
});

test('authorized PDF purchases can be recorded for reading without importing the paper', () => {
  const { request, evidence } = fixtures();
  request.purchasing = { mode: 'authorized', authorization: 'Synthetic permission for reading this quoted paper', currency: 'USD', maxPerArticle: 10, maxTotal: 10, maxArticles: 1 };
  evidence.papers[1].outcomes.purchase = { ...verified(), cost: { amount: 5, currency: 'USD' } };
  validateEvidence(request, evidence);
  assert.equal(request.importNew, false);
  assert.equal(evidence.papers[1].libraryStatus, 'not-saved');
  assert.equal(evidence.papers[1].recordId, null);
  assert.equal(evidence.papers[1].outcomes.import.status, 'not-requested');
  assert.equal(evidence.papers[1].outcomes.pdfAttachment.status, 'not-requested');
});

test('uncertain imports remain partial and do not claim newly imported records', () => {
  const { request, evidence } = fixtures();
  request.importNew = true;
  evidence.papers[1].libraryStatus = 'uncertain';
  evidence.papers[1].outcomes.import = { status: 'uncertain', detail: 'Response lost; reconcile before retry.', verification: null, cost: null };
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), 'partial');
  evidence.papers[1].libraryStatus = 'newly-imported';
  evidence.papers[1].recordId = 'new-record';
  assert.throws(() => validateEvidence(request, evidence), /requires verified import/);
});

test('discovery duplicates preserve existing reading state even when new imports would be marked', () => {
  const { request, evidence } = fixtures();
  request.importNew = true;
  request.readingList = { action: 'add', tag: 'reading-list' };
  evidence.papers[1].libraryStatus = 'existing';
  evidence.papers[1].recordId = 'discovered-existing-record';
  validateEvidence(request, evidence);
  evidence.papers[1].outcomes.readingList = verified();
  assert.throws(() => validateEvidence(request, evidence), /outside the resolved request/);
});

test('verified new imports require resulting identity and can carry an explicit reading marker', () => {
  const { request, evidence } = fixtures();
  request.importNew = true;
  request.readingList = { action: 'add', tag: 'reading-list' };
  const paper = evidence.papers[1];
  paper.libraryStatus = 'newly-imported'; paper.recordId = 'synthetic-new-record';
  paper.outcomes.import = verified(); paper.outcomes.readingList = verified();
  validateEvidence(request, evidence);
  const html = buildBrief(request, evidence)['brief.html'];
  assert.ok(!html.includes('/private/synthetic-receipt.json'));
  assert.ok(html.includes('Synthetic readback'));
});

test('verified purchase costs respect each specified cap and exact currency', () => {
  const { request, evidence } = fixtures();
  request.purchasing = { mode: 'authorized', authorization: 'Synthetic explicit permission', currency: 'USD', maxPerArticle: 10, maxTotal: 15, maxArticles: 2 };
  for (const paper of evidence.papers) paper.outcomes.purchase = { ...verified(), cost: { amount: 7.5, currency: 'USD' } };
  validateEvidence(request, evidence);
  request.purchasing.maxArticles = 1;
  assert.throws(() => validateEvidence(request, evidence), /maxArticles/);
  request.purchasing.maxArticles = 2; request.purchasing.maxTotal = 14;
  assert.throws(() => validateEvidence(request, evidence), /maxTotal/);
  request.purchasing.maxTotal = 15; evidence.papers[0].outcomes.purchase.cost.amount = 11;
  assert.throws(() => validateEvidence(request, evidence), /per-article/);
  evidence.papers[0].outcomes.purchase.cost.amount = 5; evidence.papers[0].outcomes.purchase.cost.currency = 'EUR';
  assert.throws(() => validateEvidence(request, evidence), /currency/);
});

test('complete is bounded by coverage and source access, empty never becomes complete', () => {
  const { request, evidence } = fixtures();
  evidence.coverage.discovery.status = 'complete'; evidence.coverage.discovery.matchedCount = 1;
  evidence.papers[1].sourceCoverage.level = 'full-text';
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), 'complete');
  evidence.papers[1].sourceCoverage.level = 'abstract-only';
  assert.equal(briefStatus(evidence), 'partial');
  evidence.papers = []; evidence.claims = []; evidence.examples = []; evidence.synthesis = [];
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), 'empty');
  assert.match(buildBrief(request, evidence)['brief.html'], /No included evidence/);
  evidence.coverage.discovery.status = 'failed';
  evidence.coverage.discovery.detail = 'Synthetic service failure; result absence is not established.';
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), 'partial');
});

test('render is deterministic across key order, and hashes bind exact artifact bytes', () => {
  const { request, evidence } = fixtures();
  const first = buildBrief(request, evidence);
  const reverse = value => Array.isArray(value) ? value.map(reverse) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverse(item)])) : value;
  assert.deepEqual(buildBrief(reverse(request), reverse(evidence)), first);
  const manifest = JSON.parse(first['manifest.json']);
  assert.equal(manifest.status, 'partial');
  for (const [name, descriptor] of Object.entries(manifest.files)) {
    assert.equal(descriptor.sha256, createHash('sha256').update(first[name]).digest('hex'));
    assert.equal(descriptor.bytes, Buffer.byteLength(first[name]));
  }
  assert.equal(manifest.inputSha256.request, createHash('sha256').update(canonicalJson(request)).digest('hex'));
  assert.equal(manifest.inputSha256.evidence, createHash('sha256').update(canonicalJson(evidence)).digest('hex'));
});

test('untrusted text stays escaped and every HTML fragment resolves uniquely', () => {
  const { request, evidence } = fixtures();
  const hostile = '<img src=x onerror="alert(1)"></style><script>alert(2)</script> & \'quoted\'';
  evidence.title = hostile;
  evidence.papers[0].title = hostile;
  evidence.papers[0].observations[0].text = hostile;
  evidence.papers[0].sourceUrl = 'https://example.org/?q=" onmouseover="alert(3)';
  assert.throws(() => buildBrief(request, evidence), /whitespace/);
  evidence.papers[0].sourceUrl = 'https://example.org/?q="onmouseover="alert(3)';
  const files = buildBrief(request, evidence);
  assert.ok(!files['brief.html'].includes(hostile));
  assert.match(files['brief.html'], /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.ok(files['brief.txt'].includes(hostile));
  assert.equal((files['brief.html'].match(/<script>/gu) || []).length, 1);
  const ids = [...files['brief.html'].matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const match of files['brief.html'].matchAll(/href="#([^"]+)"/gu)) assert.ok(ids.includes(match[1]), `missing anchor ${match[1]}`);
});

test('exclusive output refuses files, populated/empty directories and symlinks without changes', async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'readcube-brief-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const { request, evidence } = fixtures();
  const output = join(temporary, 'result');
  await writeBrief(request, evidence, output);
  const before = await readFile(join(output, 'brief.html'), 'utf8');
  await assert.rejects(writeBrief(request, evidence, output), { code: 'EEXIST' });
  assert.equal(await readFile(join(output, 'brief.html'), 'utf8'), before);
  assert.deepEqual((await readdir(output)).sort(), ['brief.html', 'brief.json', 'brief.txt', 'manifest.json']);
  const empty = join(temporary, 'empty'); await mkdir(empty);
  await assert.rejects(writeBrief(request, evidence, empty), { code: 'EEXIST' });
  assert.deepEqual(await readdir(empty), []);
  const file = join(temporary, 'file'); await writeFile(file, 'preserve');
  await assert.rejects(writeBrief(request, evidence, file), { code: 'EEXIST' });
  assert.equal(await readFile(file, 'utf8'), 'preserve');
  const alias = join(temporary, 'alias'); await symlink(empty, alias);
  await assert.rejects(writeBrief(request, evidence, alias), { code: 'EEXIST' });
  assert.deepEqual(await readdir(empty), []);
  const invalid = join(temporary, 'invalid'); evidence.claims[0].citations = [];
  await assert.rejects(writeBrief(request, evidence, invalid), /nonempty array/);
  assert.ok(!(await readdir(temporary)).includes('invalid'));
});

test('CLI validates, renders and fails strictly on malformed input and repeated flags', async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'readcube-brief-cli-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('./brief.mjs', import.meta.url));
  const requestPath = fileURLToPath(new URL('../assets/example-request.json', import.meta.url));
  const evidencePath = fileURLToPath(new URL('../assets/example-evidence.json', import.meta.url));
  const run = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  assert.equal(run(['validate-request', '--request', requestPath]).status, 0);
  assert.equal(run(['validate-evidence', '--request', requestPath, '--evidence', evidencePath]).status, 0);
  assert.equal(run(['render', '--request', requestPath, '--evidence', evidencePath, '--out', join(temporary, 'brief')]).status, 0);
  assert.notEqual(run(['render', '--request', requestPath, '--evidence', evidencePath, '--out', join(temporary, 'brief')]).status, 0);
  assert.notEqual(run(['validate-request', '--request', requestPath, '--request', requestPath]).status, 0);
  assert.notEqual(run(['validate-request', '--request']).status, 0);
  assert.notEqual(run(['not-a-command']).status, 0);
  const invalid = join(temporary, 'invalid.json'); await writeFile(invalid, '{');
  assert.notEqual(run(['validate-request', '--request', invalid]).status, 0);
});
