import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  keys,
  mergeCandidates,
  prepare,
  plan,
  validateEvent,
  writeNew,
  checkpoint,
  loadEvents,
} from "./intake-workflow.mjs";
import { spawnSync } from "node:child_process";
const row = {
  doi: "10.48550/arxiv.2604.17745",
  title: "Scientific agent evaluation",
  abstract: "Expert evaluation of reproducibility",
  source: "fixture_source",
  date: null,
};
const profile = {
  schema_version: 1,
  feedback: [{ doi: row.doi, verdict: "interesting" }],
  themes: [{ id: "evaluation", basis: "inferred_from_positive_examples", terms: ["expert", "reproducibility"] }],
};
const batch = (rows) => ({
  source_runs: [{ source: "fixture_source", status: "error", coverage_complete: false }],
  candidates: rows,
});
const central = JSON.parse(fs.readFileSync(new URL("../workflow-settings.example.json", import.meta.url), "utf8"));
const input = () => ({
  library: { complete: true, observationTime: "2026-10-04T12:00:00Z", papers: [] },
  batches: [batch([row])],
  profile,
  events: [],
  start: "2024-10-04",
  end: "2026-10-04",
  runId: "test_run",
  settings: structuredClone(central),
  request: { kind: "discovery" },
});
const event = (status) => ({
  schema_version: 1,
  event_id: "e1",
  run_id: "run1",
  title: row.title,
  keys: keys(row),
  status,
  resolves: [],
  pending_files: [],
  record_id: "p1",
  library_id: "l1",
  intake_list_id: "intake",
});
const paper = {
  id: "p1",
  collection_id: "l1",
  deleted: false,
  article: { title: row.title },
  ext_ids: { doi: row.doi },
  list_ids: ["intake"],
  files: [],
};
const savedWithTag = { ...event("saved"), intake_tag: "reading-list" };
delete savedWithTag.intake_list_id;
const taggedPaper = { ...paper, user_data: { tags: ["reading-list"] } };
const policy = structuredClone(central);
const review = {
  decision: "select",
  reason: "Relevant evaluation",
  identity_verified: true,
  related_versions_checked: true,
  first_publication_date: "2026-04-20",
  date_source: "https://arxiv.org/abs/2604.17745",
  access: "open_access",
  access_source: "https://arxiv.org/abs/2604.17745",
};
test("tag-based saved evidence is independent of old folder membership", () => {
  const e = { ...event("saved"), intake_tag: "reading-list" };
  delete e.intake_list_id;
  const tagged = { ...paper, list_ids: [], user_data: { tags: ["other", "reading-list"] } };
  assert.equal(validateEvent(e, tagged), e);
  for (const tags of [undefined, [], ["other"]])
    assert.throws(() => validateEvent(e, { ...paper, user_data: { tags } }), /tag_mismatch/);
  assert.equal(validateEvent(event("saved"), paper).intake_list_id, "intake");
  assert.throws(() => validateEvent(event("saved"), tagged), /readback_mismatch/);
  const i = input();
  i.events = [e];
  assert.equal(prepare(i).candidates[0].status, "previously_saved");
});
test("arxiv DOI and versioned arxiv IDs match", () => {
  assert.ok(keys(row).includes("arxiv:2604.17745"));
  assert.equal(mergeCandidates([batch([row, { ...row, doi: null, arxiv_id: "2604.17745v2" }])]).length, 1);
});
test("incomplete library cannot establish absence", () => {
  const i = input();
  i.library.complete = false;
  assert.throws(() => prepare(i));
});
test("source errors and profile reasons survive; no automatic selection", () => {
  const p = prepare(input());
  assert.equal(p.source_runs[0].status, "error");
  assert.equal(p.candidates[0].review, null);
  assert.equal(p.candidates[0].interest_signals.length, 1);
  assert.equal(plan(p, policy)[0].action, "hold");
});
test("repeated identifier-less titles retain separate observations with deterministic unique IDs", () => {
  const i = input(),
    unresolved = { ...row, doi: null, arxiv_id: null };
  i.batches = [batch([unresolved]), batch([structuredClone(unresolved), row])];
  const first = prepare(i),
    second = prepare(i);
  assert.equal(first.candidates.length, 3);
  assert.equal(new Set(first.candidates.map((c) => c.candidate_id)).size, 3);
  assert.deepEqual(
    first.candidates.map((c) => c.candidate_id),
    second.candidates.map((c) => c.candidate_id),
  );
  assert.deepEqual(
    first.candidates.slice(0, 2).map((c) => c.observations),
    [[unresolved], [unresolved]],
  );
  assert.ok(first.candidates.slice(0, 2).every((c) => c.keys.length === 0 && c.status === "needs_identifier"));
  assert.equal(
    first.candidates[2].candidate_id,
    prepare(input()).candidates[0].candidate_id,
    "Known-identity IDs are unchanged",
  );
  assert.ok(plan(first, policy).every((a) => a.action === "hold"));
});
test("saved history suppresses a paper absent from current library", () => {
  const i = input();
  i.events = [event("saved")];
  assert.equal(prepare(i).candidates[0].status, "previously_saved");
});
test("same title but distinct current DOI is version review, not proof of a duplicate", () => {
  const i = input();
  i.library.papers = [{ ...paper, ext_ids: { doi: "10.1234/other-version" } }];
  const p = prepare(i),
    c = p.candidates[0];
  c.review = review;
  assert.equal(c.status, "related_version_review");
  assert.deepEqual(c.library_record_ids, []);
  assert.deepEqual(c.related_record_ids, ["p1"]);
  assert.equal(plan(p, policy)[0].action, "hold");
});
test("title-only current matches remain held when either side lacks an identifier", () => {
  for (const missing of ["candidate", "library", "both"]) {
    const i = input();
    i.library.papers = [missing === "library" || missing === "both" ? { ...paper, ext_ids: {} } : paper];
    if (missing === "candidate" || missing === "both") i.batches = [batch([{ ...row, doi: null }])];
    const p = prepare(i),
      c = p.candidates[0];
    assert.equal(c.status, "related_version_review", missing);
    assert.deepEqual(c.library_record_ids, []);
    assert.deepEqual(c.related_record_ids, ["p1"]);
    assert.equal(plan(p, policy)[0].action, "hold");
  }
});
test("known DOI/arxiv current aliases retain suppression without matching titles", () => {
  const i = input();
  i.library.papers = [{ ...paper, article: { title: "Changed title" }, ext_ids: { arxiv: "2604.17745v4" } }];
  const c = prepare(i).candidates[0];
  assert.equal(c.status, "already_in_library");
  assert.deepEqual(c.library_record_ids, ["p1"]);
});
test("same-title saved history with another DOI is version review and cannot inherit file tasks", () => {
  const i = input();
  i.events = [
    {
      ...event("saved"),
      keys: ["doi:10.1234/other-version"],
      pending_files: [{ name: "other.pdf", reason: "pending" }],
    },
  ];
  const p = prepare(i),
    c = p.candidates[0];
  c.review = review;
  assert.equal(c.status, "related_version_review");
  assert.deepEqual(c.history_event_ids, ["e1"]);
  assert.deepEqual(c.pending_file_tasks, []);
  assert.equal(plan(p, policy)[0].action, "hold");
});
test("removed intake membership cannot reintroduce an exact saved identity", () => {
  const i = input();
  i.events = [event("saved")];
  i.library.papers = [{ ...paper, list_ids: [] }];
  const p = prepare(i);
  assert.equal(p.candidates[0].status, "previously_saved");
  assert.equal(plan(p, policy)[0].action, "hold");
});
test("dismissal stays suppressed exactly and same-title distinct identity stays held for review", () => {
  for (const exact of [true, false]) {
    const i = input();
    i.events = [
      {
        ...event("dismissed"),
        keys: exact ? keys(row) : ["doi:10.1234/other-version"],
        user_evidence: "Explicit synthetic dismissal",
      },
    ];
    const p = prepare(i);
    p.candidates[0].review = review;
    assert.equal(p.candidates[0].status, exact ? "previously_dismissed" : "related_version_review");
    assert.equal(plan(p, policy)[0].action, "hold");
  }
});
test("a shared arXiv ID cannot import both a preprint and a journal DOI or inherit the other version’s receipt", () => {
  const i = input();
  i.batches = [
    batch([
      { ...row, doi: "10.1234/bridge", title: "First title" },
      { ...row, doi: null, arxiv_id: "2604.17745v2", title: "Second title" },
      { ...row, doi: "10.1234/bridge", arxiv_id: "2604.17745", title: "Bridge title" },
    ]),
  ];
  i.events = [{ ...event("saved"), pending_files: [{ name: "preprint.pdf" }] }];
  assert.deepEqual(prepare(i).candidates[0].pending_file_tasks, []);
  i.events = [];
  i.batches.push(batch([row]));
  const p = prepare(i);
  assert.equal(p.candidates.length, 1);
  assert.equal(p.candidates[0].observations.length, 4);
  p.candidates[0].review = review;
  assert.equal(p.candidates[0].status, "related_version_review");
  assert.equal(plan(p, policy)[0].action, "hold");
});
test("unknown write blocks even when a matching library record exists", () => {
  const i = input();
  i.events = [event("outcome_unknown")];
  i.library.papers = [paper];
  assert.equal(prepare(i).candidates[0].status, "reconcile_before_write");
});
test("resolved unknown write needs exact saved resolution link", () => {
  const i = input();
  i.events = [event("outcome_unknown"), { ...event("saved"), event_id: "e2", resolves: ["e1"] }];
  assert.equal(prepare(i).candidates[0].status, "previously_saved");
});
test("unassessed omission is not negative feedback", () => {
  const i = input();
  i.profile = { ...profile, feedback: [] };
  const c = prepare(i).candidates[0];
  assert.deepEqual(c.explicit_feedback, []);
  assert.equal(c.status, "needs_semantic_review");
});
test("explicit related version held for review", () => {
  const i = input();
  i.library.papers = [{ ...paper, ext_ids: { doi: "10.1234/published" }, article: { title: "Other title" } }];
  i.batches = [batch([{ ...row, related_doi: "10.1234/published" }])];
  assert.equal(prepare(i).candidates[0].status, "related_version_review");
});
test("reviewed open-access paper plans a guarded save with the reading-list tag and never a purchase", () => {
  const p = prepare(input());
  p.candidates[0].review = review;
  const a = plan(p, policy)[0];
  assert.equal(a.action, "guarded_save_with_documents");
  assert.equal(a.intake_tag, "reading-list");
  assert.equal(a.doi, row.doi);
  assert.equal(a.purchase_allowed, false);
});
test("non-OA and unknown access remain bibliography only", () => {
  for (const access of ["not_open_access", "unknown"]) {
    const p = prepare(input());
    p.candidates[0].review = { ...review, access };
    assert.equal(plan(p, policy)[0].action, "guarded_bibliographic_save_pdf_pending");
  }
});
test("first publication date gates the save: window boundaries are inclusive, older, future and impossible dates block", () => {
  for (const [date, allowed] of [
    ["2024-10-04", true],
    ["2026-10-04", true],
    ["2026-10-05", false],
    ["2024-10-03", false],
    ["2026-02-30", false],
  ]) {
    const p = prepare(input());
    p.candidates[0].review = { ...review, first_publication_date: date };
    if (allowed) assert.equal(plan(p, policy)[0].action, "guarded_save_with_documents");
    else assert.throws(() => plan(p, policy));
  }
});
test("saved checkpoint requires exact record library identifier and intake", () => {
  validateEvent(event("saved"), paper);
  const saved = { ...event("saved"), keys: ["doi:10.1234/Ä#part"] };
  const readback = (doi) => validateEvent(saved, { ...paper, ext_ids: { doi } });
  readback("https://doi.org/10.1234/%C3%84%23part");
  assert.throws(() => readback("https://doi.org/10.1234/Ä#part"));
  assert.throws(() => readback("10.1234/ä#part"));
  for (const p of [
    { ...paper, id: "wrong" },
    { ...paper, collection_id: "wrong" },
    { ...paper, list_ids: [] },
    { ...paper, deleted: true },
  ])
    assert.throws(() => validateEvent(event("saved"), p));
});
test("checkpoint cannot overwrite, evidence tampering blocks read", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "intake-test-"));
  const journal = path.join(dir, "events");
  fs.mkdirSync(journal, { mode: 0o700 });
  const evidence = path.join(dir, "paper.json");
  writeNew(evidence, taggedPaper);
  assert.throws(() => checkpoint(event("saved"), evidence, journal), /tag_mismatch/);
  checkpoint(savedWithTag, evidence, journal);
  assert.equal(loadEvents(journal).length, 1);
  assert.throws(() => checkpoint(savedWithTag, evidence, journal));
  fs.writeFileSync(evidence, "{}");
  assert.throws(() => loadEvents(journal));
  fs.rmSync(dir, { recursive: true });
});
test("DOI-only history suppresses a changed-title arxiv-only candidate", () => {
  const i = input();
  i.events = [{ ...event("saved"), keys: ["doi:" + row.doi] }];
  i.batches = [batch([{ ...row, title: "Changed title", doi: null, arxiv_id: "2604.17745v3" }])];
  assert.equal(prepare(i).candidates[0].status, "previously_saved");
});
test("pending file task retains exact existing record", () => {
  const i = input();
  i.events = [{ ...event("saved"), pending_files: [{ name: "supplement.pdf", reason: "unavailable" }] }];
  const c = prepare(i).candidates[0];
  assert.equal(c.pending_file_tasks[0].record_id, "p1");
  assert.equal(plan(prepare(i), policy)[0].action, "hold");
});
test("resolved file tasks do not reappear", () => {
  const i = input();
  i.events = [
    { ...event("saved"), pending_files: [{ name: "supplement.pdf", reason: "pending" }] },
    { ...event("saved"), event_id: "e2", resolves: ["e1"] },
  ];
  assert.deepEqual(prepare(i).candidates[0].pending_file_tasks, []);
});
test("identical title with distinct candidate identities requires review", () => {
  const i = input();
  i.batches = [batch([row, { ...row, doi: "10.1234/alternate" }])];
  assert.ok(prepare(i).candidates.every((c) => c.status === "related_candidate_review"));
});
test("editing a review cannot clear a saved-paper hold or bypass changed sources and history", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "intake-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = (name) => path.join(dir, name);
  const put = (name, value) => {
    writeNew(file(name), value);
    return file(name);
  };
  const journal = file("events");
  fs.mkdirSync(journal);
  const settings = put("settings", { ...central, workflow_state: { storage: { backend: "files" } } });
  const i = input();
  const request = put("request", {
    library: put("library", i.library),
    batches: [put("batch", i.batches[0])],
    profile: put("profile", profile),
    history: journal,
    run_id: i.runId,
    end: i.end,
    request: i.request,
  });
  const run = (cmd, src, out) =>
    spawnSync(process.execPath, [path.join(import.meta.dirname, "intake-workflow.mjs"), cmd, src, out], {
      env: { READCUBE_WORKFLOW_SETTINGS: settings },
    }).status;
  const reviewed = (name) => {
    assert.equal(run("prepare", request, file(name)), 0);
    const p = JSON.parse(fs.readFileSync(file(name)));
    p.candidates[0].review = review;
    return p;
  };
  const initial = put("reviewed", reviewed("initial"));
  assert.equal(run("plan", initial, file("screen")), 0);
  assert.equal(JSON.parse(fs.readFileSync(file("screen"))).actions[0].action, "hold");
  const evidence = put("paper", taggedPaper);
  assert.equal(
    run(
      "checkpoint",
      put("wrong", { event: savedWithTag, evidence_path: evidence, storage_binding: { backend: "pocketbase" } }),
      journal,
    ),
    1,
  );
  assert.throws(() => checkpoint(event("outcome_unknown"), evidence, journal), /requires_pocketbase/);
  assert.equal(loadEvents(journal).length, 0);
  checkpoint(savedWithTag, evidence, journal);
  assert.equal(run("plan", initial, file("stale")), 1);
  const held = reviewed("again");
  assert.equal(held.candidates[0].status, "previously_saved");
  const valid = put("valid", held);
  assert.equal(run("plan", valid, file("hold")), 0);
  held.candidates[0].status = "needs_semantic_review";
  assert.equal(run("plan", put("tampered", held), file("unsafe")), 1);
  assert.ok(!fs.existsSync(file("unsafe")));
  fs.appendFileSync(file("batch"), " ");
  assert.equal(run("plan", valid, file("changed")), 1);
});
