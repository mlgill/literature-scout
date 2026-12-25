import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { resolveWorkflowRequest } from "./workflow-request.mjs";
import { prepare, plan, planSummary } from "./intake-workflow.mjs";
import { planMaintenanceRequest } from "./library-enrichment.mjs";
const settings = JSON.parse(fs.readFileSync(new URL("../workflow-settings.example.json", import.meta.url)));
const request = {
  kind: "discovery",
  topics: [{ topic: "one-off NMR", query: "NMR diffusion", list: null, seed_tag: null }],
  desired_count: 2,
  window: { start: "2020-01-01", end: "2026-10-05" },
};
test("one-off topic/count/window use explicit config without mutating it or preferences", () => {
  const before = JSON.stringify(settings),
    result = resolveWorkflowRequest(settings, request, "2026-10-05");
  assert.deepEqual(result.effective.topics, request.topics);
  assert.equal(result.effective.desired_count, 2);
  assert.equal(result.effective.reuse_preferences, true);
  assert.equal(result.provenance.topics, "request");
  assert.equal(result.persistent_interest_update, false);
  assert.equal(result.scheduling_change, false);
  assert.equal(JSON.stringify(settings), before);
});
test("addition/maintenance do not inherit discovery age gate or recurring topic queries", () => {
  for (const kind of ["addition", "maintenance"]) {
    const r = resolveWorkflowRequest(settings, { kind }, "2026-10-05");
    assert.equal(r.effective.window, null);
    assert.deepEqual(r.effective.topics, []);
    assert.equal(r.provenance.window, "not_applicable");
  }
});
const profile = { schema_version: 1, themes: [{ id: "nmr", basis: "explicit", terms: ["NMR"] }], feedback: [] };
const input = () => ({
  library: { complete: true, observationTime: "2026-10-05T12:00:00Z", papers: [] },
  batches: [
    { source_runs: [], candidates: [{ source: "test", title: "NMR methods", doi: "10.1234/a", abstract: "NMR" }] },
  ],
  profile,
  events: [],
  start: "2020-01-01",
  end: "2026-10-05",
  runId: "custom",
  settings,
  request,
});
const review = {
  decision: "select",
  reason: "Matches requested topic",
  identity_verified: true,
  related_versions_checked: true,
  first_publication_date: "2020-04-01",
  date_source: "https://example.org/paper",
  access: "open_access",
  access_source: "https://example.org/paper",
};
test("custom request retains preferences, permits custom dates, reports underfill; changed policy fails", () => {
  const before = JSON.stringify(profile),
    prepared = prepare(input());
  prepared.candidates[0].review = review;
  assert.equal(prepared.candidates[0].interest_signals.length, 1);
  const actions = plan(prepared, settings);
  assert.equal(actions[0].action, "guarded_save_with_documents");
  assert.equal(planSummary(prepared, actions).selection_shortfall, 1);
  assert.equal(JSON.stringify(profile), before);
  prepared.window = null;
  assert.throws(() => plan(prepared, settings), /changed_request_window/);
  prepared.window = prepared.workflow.effective.window;
  const changed = structuredClone(settings);
  changed.composition.processing.ocr = "skip";
  assert.throws(() => plan(prepared, changed), /changed_workflow/);
});
test("explicit addition of old paper can skip PDF while preserving metadata/tag stages", () => {
  const i = input();
  i.start = null;
  i.request = {
    kind: "addition",
    processing: { metadata: true, main_pdf: false, ocr: "skip", topic_tags: true, supplements: false },
  };
  const p = prepare(i);
  p.candidates[0].review = { ...review, first_publication_date: null, date_source: null };
  const a = plan(p, settings)[0];
  assert.equal(a.action, "guarded_bibliographic_save_pdf_not_requested");
  assert.equal(a.processing.metadata, true);
  assert.equal(a.processing.topic_tags, true);
});
test("count cap never truncates silently or pads with unrelated papers", () => {
  const i = input();
  i.request = { ...request, desired_count: 1 };
  i.batches[0].candidates.push({ source: "test", title: "Other NMR methods", doi: "10.1234/b" });
  const p = prepare(i);
  for (const c of p.candidates) c.review = review;
  assert.throws(() => plan(p, settings), /selection_exceeds/);
});
test("request CLI uses explicit config and writes only a new private resolved output", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "readcube-request-cli-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const config = path.join(dir, "settings.json"),
    req = path.join(dir, "request.json"),
    out = path.join(dir, "resolved.json");
  fs.writeFileSync(config, JSON.stringify(settings));
  fs.writeFileSync(req, JSON.stringify(request));
  const before = fs.readFileSync(config),
    script = fileURLToPath(new URL("./workflow-request.mjs", import.meta.url));
  const run = () =>
    spawnSync(process.execPath, [script, req, "2026-10-05", out], {
      encoding: "utf8",
      env: { ...process.env, READCUBE_WORKFLOW_SETTINGS: config },
    });
  assert.equal(run().status, 0);
  assert.deepEqual(fs.readFileSync(config), before);
  const resolved = JSON.parse(fs.readFileSync(out));
  assert.equal(resolved.effective.desired_count, request.desired_count);
  assert.equal(resolved.persistent_interest_update, false);
  assert.equal(fs.statSync(out).mode & 0o777, 0o600);
  const outputBefore = fs.readFileSync(out);
  assert.notEqual(run().status, 0);
  assert.deepEqual(fs.readFileSync(out), outputBefore);
});
test("approved vocabulary changes flow through discovery, explicit additions and maintenance", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "readcube-cross-mode-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const vocabulary = JSON.parse(fs.readFileSync(new URL("../references/topic-vocabulary.json", import.meta.url)));
  const location = path.join(dir, "vocabulary.json");
  fs.writeFileSync(location, JSON.stringify(vocabulary));
  const config = structuredClone(settings);
  config.topic_vocabulary_path = location;
  const paper = {
    id: "existing",
    collection_id: "lib",
    deleted: false,
    article: { title: "Existing older paper" },
    ext_ids: { doi: "10.1234/existing" },
    files: [],
    list_ids: [],
    user_data: { tags: ["new-approved-topic"], unread: true },
  };
  const library = { complete: true, observationTime: "2026-10-05T12:00:00Z", papers: [paper] };
  const i = { ...input(), settings: config, library };
  const old = prepare(i);
  old.candidates[0].review = review;
  assert.deepEqual(old.topic_vocabulary.review.eligibleTopics, []);
  vocabulary.topics.push({
    name: "new-approved-topic",
    kind: "topic",
    include: "Explicitly approved substantive topic.",
    exclude: "Incidental mentions.",
  });
  fs.writeFileSync(location, JSON.stringify(vocabulary));
  assert.throws(() => plan(old, config), /changed_topic_vocabulary/);
  const settingsBefore = JSON.stringify(config),
    profileBefore = JSON.stringify(profile);
  for (const kind of ["discovery", "addition"]) {
    const next = prepare({
      ...i,
      start: kind === "discovery" ? i.start : null,
      request: kind === "discovery" ? request : { kind },
    });
    assert.deepEqual(
      next.topic_vocabulary.review.eligibleTopics.map((t) => t.name),
      ["new-approved-topic"],
    );
  }
  const maintenance = planMaintenanceRequest({
    settings: config,
    request: { kind: "maintenance", scope: { kind: "records", recordIds: ["existing"] } },
    skillRoot: fileURLToPath(new URL("../", import.meta.url)),
    liveTagInventory: { complete: true, tags: [{ name: "new-approved-topic", count: 1, paperIds: ["existing"] }] },
    snapshot: { ...library, libraryId: "lib" },
    checkpoints: [],
    textAssessments: [],
    now: "2026-10-05T12:01:00Z",
  });
  assert.deepEqual(
    maintenance.taxonomy.map((t) => t.name),
    ["new-approved-topic"],
  );
  assert.equal(JSON.stringify(config), settingsBefore);
  assert.equal(JSON.stringify(profile), profileBefore);
  assert.equal(maintenance.profileWrites, false);
  assert.deepEqual(paper.user_data.tags, ["new-approved-topic"]);
});

test("a fresh search stops at the shortlist and a configured search offers filing with the chosen tag", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "scout-screen-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("./workflow-request.mjs", import.meta.url));
  const run = () => spawnSync(process.execPath, [script, "after-screening"], { env: { HOME: home }, encoding: "utf8" });
  assert.deepEqual(JSON.parse(run().stdout), { action: "screen" });
  const folder = path.join(home, ".config", "literature-scout");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, "workflow-settings.json"),
    JSON.stringify({ after_screening: "zotero", composition: { destination: { intake_tag: "To read" } } }),
  );
  assert.deepEqual(JSON.parse(run().stdout), { action: "file", provider: "zotero", tag: "To read" });
});
