import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

function host(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "review-fixture-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const scope = { connection: "FIXTURE", contract: 1, library: "users/0", provider: "zotero" };
  const startedAt = new Date().toISOString(),
    expiresAt = new Date(Date.now() + 120000).toISOString();
  const result = (body) => ({ content: [{ type: "text", text: JSON.stringify(body) }] });
  const fingerprint = createHash("sha256").update("").digest("hex");
  const base = {
    capabilities: result({ ...scope, writes: true, operations: ["records", "collection", "search"] }),
    tools: ["library_capabilities", "library_snapshot", "library_inventory", "library_preview", "library_apply"],
  };

  const request = { scope, startedAt, expiresAt, unresolved: [] };
  const identity = [scope.provider, scope.connection, scope.library];
  const hash = (v) =>
    createHash("sha256")
      .update(
        JSON.stringify(v, (_, value) =>
          value && typeof value === "object" && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
            : value,
        ),
      )
      .digest("hex");
  // Construct even a faulty proposal with a matching digest. The CLI must check the requested change independently.
  function proposal(action, plan) {
    const { expiresAt } = request;
    request.action = action;
    const reviewId = "85a2f44e-4e1f-4ab2-b287-dc99d643c8ed";
    const digest = hash({ action, expiresAt, plan, reviewId, scope });
    const preview = { ...base, preview: result({ digest, reviewId, plan, expiresAt }) };
    function journal(key, extra, current = false) {
      const { method, path, version, body } = plan;
      const intent = { digest, kind: action.kind, method, path, version, bodyFingerprint: hash(body), ...extra };
      const name = hash({ body, identity, path, version: method === "PATCH" ? version : null });
      const outcome = { digest, status: "verified", key };
      writeFileSync(
        join(dir, name + ".verified"),
        (current
          ? [
              JSON.stringify(
                current === "dialog"
                  ? { ...intent, dialogCodeMatched: true }
                  : { ...intent, localReview: true, permissions: 1 },
              ),
              JSON.stringify({ written: key }),
              JSON.stringify(outcome),
              "",
            ]
          : [JSON.stringify(intent), JSON.stringify(outcome), ""]
        ).join("\n"),
        {
          mode: 0o600,
        },
      );
      return { ...preview, receipt: result(outcome) };
    }
    return { digest, preview, journal };
  }
  function run(mode, capture, expected) {
    writeFileSync(join(dir, "request"), JSON.stringify(request));
    writeFileSync(join(dir, "capture"), JSON.stringify(capture));
    const r = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, "zotero-review.mjs"),
        mode,
        "request",
        "capture",
        ...(mode === "receipt" ? [dir] : []),
      ],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(r.status, expected ? 0 : 1, r.stderr);
    if (expected) assert.equal(JSON.parse(r.stdout).status, expected);
    else assert.equal(r.stdout, "");
    assert.doesNotMatch(r.stderr, /Synthetic study/);
  }

  return {
    dir,
    scope,
    request,
    base,
    result,
    fingerprint,
    proposal,
    run,
    pending: join(dir, hash(identity) + ".pending"),
  };
}

test("a partial scan, unresolved duplicate or uncertain dispatch cannot pass as a verified Zotero import", (t) => {
  const { scope, request, base, result, fingerprint, proposal, run, pending } = host(t);
  const fields = {
    title: "Synthetic study",
    repository: "Archive",
    archiveID: "0001",
    creators: [{ creatorType: "author", name: "Group" }],
    abstractNote: "Synthetic summary",
  };
  const action = { evidence: "Fixture title page", fields, itemType: "preprint", kind: "import_article" };
  const { startedAt } = request;
  const scan = {
    ...scope,
    fields,
    complete: true,
    observedAt: startedAt,
    count: 0,
    matches: [],
    fingerprint,
    libraryVersion: 1,
  };

  base.inventory = result(scan);
  const path = "users/0/items";
  const { digest, preview, journal } = proposal(action, {
    before: { account: null, complete: true, count: 0, evidence: action.evidence, fingerprint, version: 1 },
    body: [{ itemType: "preprint", ...fields }],
    method: "POST",
    path,
    target: path,
    version: 1,
  });
  const verified = { digest, status: "verified", key: "PAPR2345" };
  run("inventory", base, "no_title_or_doi_match");
  fields.itemType = "book";
  run("inventory", { ...base, inventory: result(scan) });
  delete fields.itemType;
  for (const change of [
    { complete: false },
    { provider: "readcube" },
    { matches: [{ id: "ABC23456" }] },
    { observedAt: "2020-01-01T00:00:00.000Z" },
  ])
    run("inventory", { ...base, inventory: result({ ...scan, ...change }) });
  run("preview", preview, "review_only");
  request.unresolved.push("conflicting version");
  run("preview", preview);
  request.unresolved = [];
  run("receipt", preview);
  run("receipt", { ...preview, receipt: { isError: true, ...result({ error: "reconciliation_required" }) } });

  run("receipt", { ...preview, receipt: result({ ...verified, digest: "another" }) });
  run("receipt", { ...preview, receipt: result(verified) });

  const complete = journal(verified.key, {});
  run("receipt", { ...preview, receipt: result({ ...verified, key: "OTHR2345" }) });
  run("receipt", complete, "verified_provider_receipt");
  run("receipt", journal(verified.key, {}, true), "verified_provider_receipt");
  run("receipt", journal(verified.key, {}, "dialog"), "verified_provider_receipt");
  writeFileSync(pending, "", { mode: 0o600 });
  run("receipt", complete);
});

test("a page repair cannot also replace the title, drop tags or file a different paper", (t) => {
  const { run, proposal, base, fingerprint } = host(t);
  const id = "PAPR2345",
    revision = 1,
    path = "users/0/items",
    account = "a".repeat(64);
  const patch = (action, fields, body, before) =>
    proposal(
      { ...action, id, revision },
      {
        method: "PATCH",
        target: id,
        path: path + "/" + id,
        version: revision,
        before: { account, fields, preserve: fingerprint, ...before },
        body,
      },
    );
  const evidence = "Synthetic title page",
    fields = { pages: "4-7" },
    repair = { kind: "repair_article", fields, evidence };
  run(
    "preview",
    patch(repair, { pages: null, title: "Original" }, { ...fields, title: "Changed" }, { evidence }).preview,
  );
  const author = { creators: [{ creatorType: "author", name: "Consortium" }] };
  const change = { ...repair, fields: author };
  run("preview", patch(change, { creators: [] }, author, { evidence }).preview, "review_only");
  run(
    "preview",
    patch(change, { creators: [] }, { creators: [{ creatorType: "author", name: "Other" }] }, { evidence }).preview,
  );
  const correction = patch(repair, { pages: null }, fields, { evidence });
  run("inventory", base);
  run("preview", correction.preview, "review_only");
  run("receipt", correction.journal("OTHR2345", {}));
  run("receipt", correction.journal(id, {}), "verified_provider_receipt");
  run(
    "preview",
    patch({ kind: "add_tag", tag: "Read" }, { tags: [{ tag: "Keep" }] }, { tags: [{ tag: "Read" }] }, {}).preview,
  );
  const collection = { id: "COLL2345", revision, name: "Reading", parent: false };
  run(
    "preview",
    patch(
      { kind: "membership", operation: "remove", collection: collection.id },
      { collections: [collection.id, "KEEP2345"] },
      { collections: [] },
      { collection },
    ).preview,
  );
  const create = (action, path, body, before) =>
    proposal(action, {
      method: "POST",
      path,
      target: path,
      body: [body],
      version: revision,
      before: { complete: true, count: 0, account, fingerprint, version: revision, ...before },
    });
  const folder = (name) =>
    create({ kind: "create_collection", name }, "users/0/collections", { name, parentCollection: false }, {});
  run("preview", folder("Reading").preview, "review_only");
  run("preview", folder(" ").preview);
  const note = (parentItem) =>
    create(
      { kind: "add_note", id, revision, text: "x < y" },
      path,
      { itemType: "note", parentItem, note: "<p>x &lt; y</p>" },
      { parent: id, revision },
    );
  run("preview", note("OTHR2345").preview);
  const child = note(id);
  run("preview", child.preview, "review_only");
  run("receipt", child.journal("NOTE2345", { parent: id, parentRevision: 2 }));
  run("receipt", child.journal("NOTE2345", { parent: id, parentRevision: revision }), "verified_provider_receipt");
});

test("a DOI link resolves locally without mixing duplicate observations or mislabeling a preprint", (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "candidate-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const row = {
    source: "crossref",
    source_id: "10.1234/Study",
    sourceType: "journal-article",
    reportedDateGate: "eligible",
    sourceAuthors: [{ given: "E", family: "Example" }],
    sourceVenue: ["Journal"],
    title: "Result",
    date: "2025-06-24",
    date_kind: "published",
    sameIdentifiers: [],
    url: "https://doi.org/10.1234/study",
    doi: "10.1234/study",
  };
  function run(name, identifier, candidates, ok) {
    writeFileSync(
      join(dir, "input"),
      JSON.stringify({
        candidates,
        source_runs: [
          { source: "crossref", status: "partial" },
          { source: "arxiv", status: "complete" },
          { source: "openalex", status: "complete" },
        ],
      }),
    );
    writeFileSync(join(dir, "select"), JSON.stringify({ identifier }));
    const out = join(dir, name);
    const r = spawnSync(process.execPath, [join(import.meta.dirname, "candidate.mjs"), "input", "select", out], {
      cwd: dir,
    });
    assert.equal(r.status, ok ? 0 : 1);
    if (ok) return JSON.parse(readFileSync(out)).action;
  }
  const action = run("article", "https://doi.org/10.1234/STUDY", [row], true);
  assert.equal(action.fields.creators[0].lastName, "Example");
  const { scope, base, request, proposal, run: verify, result, fingerprint } = host(t);
  const { itemType, ...legacy } = action;
  const scan = {
    ...scope,
    fields: legacy.fields,
    complete: true,
    observedAt: request.startedAt,
    count: 0,
    matches: [],
    fingerprint,
    libraryVersion: 1,
  };
  base.inventory = result(scan);
  const path = "users/0/items";
  const { preview } = proposal(legacy, {
    before: { account: null, complete: true, count: 0, evidence: legacy.evidence, fingerprint, version: 1 },
    body: [{ itemType: "journalArticle", ...legacy.fields }],
    method: "POST",
    path,
    target: path,
    version: 1,
  });
  verify("preview", preview, "review_only");
  run("conflict", row.doi, [row, { ...row, title: "Different" }], false);
  const work = "https://openalex.org/W1234";
  const alternate = {
    ...row,
    source: "openalex",
    sourceType: "article",
    source_id: work,
    url: work,
    title: "Different",
  };
  assert.equal(run("openalex", work, [alternate], true).fields.DOI, row.doi);
  run("stale-flags", work, [alternate, row], false);
  const early = {
    ...row,
    source: "arxiv",
    sourceType: "preprint",
    date_kind: "first_posted",
    arxiv_id: "2510.12345",
    source_id: "2510.12345v1",
    url: "https://arxiv.org/abs/2510.12345v1",
  };
  run("published", early.url, [early], false);
  assert.equal(run("preprint", early.url, [{ ...early, doi: null }], true).fields.archiveID, early.source_id);
});

import { filing } from "./zotero-filing.mjs";
test("a vetted save stops before import when a topic changes or the chosen folder moves", async (t) => {
  const { scope, base, result, fingerprint, request, proposal, dir: directory } = host(t);
  const fields = { title: "Synthetic assay", DOI: "10.1234/fixture", abstractNote: "Measures decay over time." };
  const report = {
    kind: "vetted",
    observedAt: request.startedAt,
    citation: "Sample",
    version: "v1",
    itemType: "journalArticle",
    fields,
  };
  const topic = { name: "kinetics", kind: "topic", include: "time courses", exclude: "static measurements" };
  const vocabulary = {
    schema_version: 1,
    revision: "A",
    topics: [topic, { name: "reading-list", kind: "workflow-marker", include: "intake", exclude: "scientific topics" }],
    retired: [],
  };
  const folder = { id: "FOLD2345", name: "Queue", parent: false };
  const decision = {
    provider: "zotero",
    identifier: fields.DOI,
    identityReview: "Checked exact version and prior intake",
    unresolved: [],
    repair: null,
    collection: { ...folder },
    abstain: null,
    topics: [{ name: topic.name, quote: "decay over time", reason: "Measures rate", exclusionReview: "Longitudinal" }],
  };
  let sent = false;
  async function call(name, args) {
    if (name === "library_capabilities") return base.capabilities;
    if (name === "library_catalog" || name === "library_browse") {
      const rows =
        name === "library_catalog"
          ? vocabulary.topics.map((x) => ({ tag: x.name, count: 1 }))
          : [{ ...folder, revision: 1 }];
      return result({ ...scope, libraryVersion: 1, rows, total: rows.length, next: null, complete: true });
    }
    if (name === "library_inventory")
      return result({
        ...scope,
        libraryVersion: 1,
        fields,
        observedAt: new Date().toISOString(),
        complete: true,
        count: 1,
        matches: [],
        fingerprint,
      });
    if (name === "library_preview") {
      request.expiresAt = args.expiresAt;
      const path = "users/0/items";
      return proposal(args.action, {
        method: "POST",
        path,
        target: path,
        body: [{ ...fields, itemType: report.itemType }],
        version: 1,
        before: { version: 1, complete: true, count: 1, fingerprint, evidence: args.action.evidence },
      }).preview.preview;
    }
    sent = true;
    assert.equal(name, "library_apply");
    throw Error("native review reached");
  }
  const input = { call, tools: base.tools, directory, report, decision, vocabulary, intakeTag: "To read" };
  assert.equal((await filing({ ...input, mode: "plan" })).status, "planned");
  await assert.rejects(filing({ ...input, intakeTag: "Different queue", mode: "file" }));
  topic.include = "equilibrium only";
  await assert.rejects(filing({ ...input, mode: "file" }));
  topic.include = "time courses";
  folder.parent = "BASE2345";
  await assert.rejects(filing({ ...input, mode: "file" }));
  assert.equal(sent, false);
  folder.parent = false;
  await assert.rejects(filing({ ...input, mode: "file" }), /native review reached/);
});

// A stand-in for the installed read-only launcher, answering the calls that list choices.
const READER = `
const scope = { contract: 1, provider: "zotero", connection: "fixture", library: "users/0" };
const page = (rows) => ({ ...scope, libraryVersion: 1, rows, total: rows.length, next: null, complete: true });
const tools = {
  library_capabilities: { ...scope, writes: false, operations: ["records"] },
  library_catalog: page([{ tag: "kinetics" }, { tag: "reading-list" }]),
  library_browse: page([{ id: "FOLD2345", name: "Queue", parent: false }]),
};
require("node:readline")
  .createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const result =
      method === "initialize"
        ? { protocolVersion: params.protocolVersion, serverInfo: { name: "zotero-mcp" }, capabilities: { tools: {} } }
        : method === "tools/list"
          ? { tools: Object.keys(tools).map((name) => ({ name })) }
          : { content: [{ type: "text", text: JSON.stringify(tools[params.name]) }] };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
  });
`;

test("the filing command lists choices in any owner-only run directory outside Git", (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "filing-home-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, ".local/share/zotero-mcp"), { recursive: true });
  writeFileSync(join(home, ".local/share/zotero-mcp/reader.cjs"), READER);
  const topics = [
    { name: "kinetics", kind: "topic", include: "time courses", exclude: "static measurements" },
    { name: "reading-list", kind: "workflow-marker", include: "intake", exclude: "scientific topics" },
  ];
  const vocabulary = join(home, "vocabulary.json");
  writeFileSync(vocabulary, JSON.stringify({ schema_version: 1, revision: "A", topics, retired: [] }));
  const settings = join(home, "settings.json");
  writeFileSync(settings, JSON.stringify({ topic_vocabulary_path: vocabulary }));
  const choices = (directory) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "zotero-filing.mjs"), "zotero", "choices", directory], {
      cwd: home,
      env: { HOME: home, READCUBE_WORKFLOW_SETTINGS: settings },
      encoding: "utf8",
    });
  // A run directory outside ~/.local/state.
  const directory = mkdtempSync(join(home, "run-"));
  const ok = choices(directory);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { status: "choices", topics: 1, markers: 1, collections: 1 });
  assert.deepEqual(JSON.parse(readFileSync(join(directory, "choices.json"), "utf8")).collections, [
    { id: "FOLD2345", name: "Queue", parent: false },
  ]);
  // A relative path and a directory inside a Git worktree stop before the launcher starts.
  mkdirSync(join(home, "checkout/.git"), { recursive: true });
  for (const refused of ["run", mkdtempSync(join(home, "checkout/run-"))]) {
    const r = choices(refused);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /Stopped during input/);
  }
});

test("filing choices accepts a write-capable server while plan and file still require writes", async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "filing-writes-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, ".local/share/zotero-mcp"), { recursive: true });
  const writerReader = `
const scope = { contract: 1, provider: "zotero", connection: "fixture", library: "users/0" };
const page = (rows) => ({ ...scope, libraryVersion: 1, rows, total: rows.length, next: null, complete: true });
const tools = {
  library_capabilities: { ...scope, writes: true, operations: ["records"] },
  library_catalog: page([{ tag: "kinetics" }, { tag: "reading-list" }]),
  library_browse: page([{ id: "FOLD2345", name: "Queue", parent: false }]),
};
require("node:readline")
  .createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (method === "notifications/initialized") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }) + "\\n");
      return;
    }
    if (id === undefined) return;
    if (method === "tools/call" && !Object.hasOwn(tools, params.name)) process.exit(3);
    const result =
      method === "initialize"
        ? { protocolVersion: params.protocolVersion, serverInfo: { name: "zotero-mcp" }, capabilities: { tools: {} } }
        : method === "tools/list"
          ? { tools: Object.keys(tools).map((name) => ({ name })) }
          : { content: [{ type: "text", text: JSON.stringify(tools[params.name]) }] };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
  });
`;
  writeFileSync(join(home, ".local/share/zotero-mcp/reader.cjs"), writerReader);
  const topics = [
    { name: "kinetics", kind: "topic", include: "time courses", exclude: "static measurements" },
    { name: "reading-list", kind: "workflow-marker", include: "intake", exclude: "scientific topics" },
  ];
  const vocabulary = { schema_version: 1, revision: "A", topics, retired: [] };
  const vocabularyFile = join(home, "vocabulary.json");
  writeFileSync(vocabularyFile, JSON.stringify(vocabulary));
  const settings = join(home, "settings.json");
  writeFileSync(settings, JSON.stringify({ topic_vocabulary_path: vocabularyFile }));
  const directory = mkdtempSync(join(home, "run-"));
  const ok = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "zotero-filing.mjs"), "zotero", "choices", directory],
    { cwd: home, env: { HOME: home, READCUBE_WORKFLOW_SETTINGS: settings }, encoding: "utf8" },
  );
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { status: "choices", topics: 1, markers: 1, collections: 1 });

  const { scope, result, request } = host(t);
  const fields = { title: "Synthetic assay", DOI: "10.1234/fixture", abstractNote: "Measures decay over time." };
  const report = {
    kind: "vetted",
    observedAt: request.startedAt,
    citation: "Sample",
    version: "v1",
    itemType: "journalArticle",
    fields,
  };
  const decision = {
    provider: "zotero",
    identifier: fields.DOI,
    identityReview: "Checked exact version",
    unresolved: [],
    repair: null,
    collection: null,
    abstain: "Not in scope",
    topics: [],
  };
  const readOnly = async () => result({ ...scope, writes: false, operations: ["records"] });
  for (const mode of ["plan", "file"]) {
    await assert.rejects(
      filing({ mode, call: readOnly, tools: [], directory, report, decision, vocabulary, intakeTag: "reading-list" }),
    );
  }
});
