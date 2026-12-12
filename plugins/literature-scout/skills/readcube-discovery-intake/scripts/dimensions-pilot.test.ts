import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  project,
  repositoryEvidence,
  recommendationParams,
  collectorWorkflow,
  collectorRequestUrl,
  collectPages,
} from "./dimensions-pilot.ts";
test("actual request builder and page runner honor custom query/window and bounded budget without subscriptions", async () => {
  const settings = JSON.parse(fs.readFileSync(new URL("../workflow-settings.example.json", import.meta.url), "utf8"));
  settings.composition.collector.page_size = 17;
  settings.composition.collector.max_pages = 3;
  const before = JSON.stringify(settings),
    topic = { topic: "custom NMR", query: "(NMR AND diffusion)", list: null, seed_tag: null };
  const w = collectorWorkflow(
    settings,
    { kind: "discovery", topics: [topic], desired_count: 1, window: { start: "2010-01-01", end: "2026-01-01" } },
    "2026-10-05",
  );
  const url = collectorRequestUrl(settings, w, "library", topic, "search")!;
  assert.equal(url.searchParams.get("query"), "(NMR AND diffusion) AND publication_date:[2010-01-01 TO 2026-01-01]");
  assert.equal(url.searchParams.get("size"), "17");
  assert.equal(collectorRequestUrl(settings, w, "library", topic, "recommended"), null);
  const calls: string[] = [],
    candidates: any[] = [],
    progress = { count: 0, pages: 0, providerTotal: null, pageIdentities: [] };
  await collectPages(
    url,
    w.effective.collector.max_pages,
    (r) => project(r, "test", topic.topic, w.effective.window.start, w.effective.window.end),
    async (u) => {
      calls.push(u.href);
      return {
        results: [{ doi: `10.1234/${calls.length}`, title: "NMR result" }],
        total: 20,
        scroll_id: `cursor${calls.length}`,
      };
    },
    candidates,
    progress,
  );
  assert.equal(calls.length, 3);
  assert.equal(candidates.length, 3, "Target count is selection request, not premature collection cutoff");
  assert.equal(progress.pages, 3);
  assert.ok(calls.every((u) => u.startsWith("https://services.readcube.com/articles/search?")));
  assert.equal(new URL(calls[2]).searchParams.get("scroll_id"), "cursor2");
  assert.equal(JSON.stringify(settings), before);
  assert.equal(w.persistent_interest_update, false);
  const rec = collectorRequestUrl(settings, w, "library", { ...topic, list: "seed" }, "recommended")!;
  assert.equal(rec.searchParams.has("from_date"), false, "Custom date ranges request all years before exact screening");
});
test("native recommendation last-year or anytime range derives from explicit central months", () => {
  for (const months of [1, 6, 12])
    assert.deepEqual(
      recommendationParams({ discovery: { lookback_months: months } }, "library", "list", "2026-10-04"),
      { collection_id: "library", list_id: "list", from_date: "2025-10-04T00:00:00.000Z" },
    );
  for (const months of [13, 24])
    assert.deepEqual(
      recommendationParams({ discovery: { lookback_months: months } }, "library", "list", "2026-10-04"),
      { collection_id: "library", list_id: "list" },
    );
  assert.throws(() => recommendationParams({}, "library", "list", "2026-10-04"));
});
test("ChemRxiv DOI preserves missing journal and provides explicit source inference", () => {
  const r = project({ doi: "10.26434/chemrxiv-2024-3d5f7" }, "s", "t", "2025-10-03", "2026-10-03");
  assert.equal(r.journal, null);
  assert.equal(r.repository, "ChemRxiv");
  assert.equal(r.repository_basis, "doi");
});
test("observed repository takes precedence and shared DOI prefixes stay unresolved", () => {
  assert.deepEqual(repositoryEvidence({ journal: "bioRxiv", doi: "10.64898/example" }), {
    repository: "bioRxiv",
    repository_basis: "journal",
  });
  assert.deepEqual(repositoryEvidence({ doi: "10.1101/example" }), { repository: null, repository_basis: null });
  assert.deepEqual(repositoryEvidence({ doi: "10.64898/example" }), { repository: null, repository_basis: null });
});
test("month-only dates stay unknown, no first-day invention", () => {
  const r = project({ year: "2026", month: "2", title: "Paper" }, "source", "topic", "2025-10-03", "2026-10-03");
  assert.equal(r.date, null);
  assert.equal(r.date_kind, "unknown");
  assert.equal(r.window_status, "unknown");
});
test("exact dates checked inclusively, future and old excluded", () => {
  for (const [date, expected] of [
    ["2025-10-03", "within"],
    ["2026-10-03", "within"],
    ["2026-10-04", "outside"],
    ["2025-10-02", "outside"],
  ]) {
    assert.equal(project({ publication_date: date }, "s", "t", "2025-10-03", "2026-10-03").window_status, expected);
  }
});
test("projection excludes response secrets, signed URLs and arbitrary fields", () => {
  const r = project(
    {
      title: "P",
      auth_token: "secret",
      cookie: "secret",
      url: "https://example.com/?signature=secret",
      download_url: "secret",
      user: { email: "secret" },
    },
    "s",
    "t",
    "2025-10-03",
    "2026-10-03",
  );
  assert.ok(!JSON.stringify(r).includes("secret"));
  assert.equal(r.url, null);
});
// Catches: a sign-in whose session cookie is lost or sent to the wrong host (the copied cookie library in vendor/ with
// its rewritten import, or a change to how the collector stores cookies). The user's discovery run would fail to
// authenticate, or the ReadCube session would leak to another host. Also catches topics from the user's settings being
// skipped or paired with the wrong recommendation list, and a skipped recommendation source missing from the summary.
test("the collector signs in, sends the ReadCube session only to ReadCube hosts and writes its candidates", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "collector-sign-in-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const library = "11111111-1111-4111-8111-111111111111",
    list = "22222222-2222-4222-8222-222222222222",
    log = path.join(root, "requests.jsonl");
  // Only the outside world is fake. Credential executables: security returns a service token, op the login field.
  fs.writeFileSync(path.join(root, "security"), "#!/bin/sh\nprintf 'ops_fixture\\n'\n", { mode: 0o700 });
  fs.writeFileSync(
    path.join(root, "op"),
    "#!/bin/sh\ncase \"$2\" in */username) printf 'reader@example.invalid\\n';; *) printf 'fixture-password\\n';; esac\n",
    { mode: 0o700 },
  );
  // ReadCube: shapes from the companion readcube-mcp transport fixtures (sign-in, collections, lists) and from the
  // result pages the collector validates (results, total, scroll_id). Every request is logged with its Cookie header.
  const fake = path.join(root, "fake-readcube.mjs");
  fs.writeFileSync(
    fake,
    `import fs from 'node:fs';
const library=${JSON.stringify(library)},list=${JSON.stringify(list)};
const json=(body,headers={})=>new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json',...headers}});
globalThis.fetch=async(input,options={})=>{
  const url=new URL(String(input));
  fs.appendFileSync(process.env.FAKE_READCUBE_LOG,JSON.stringify({host:url.host,path:url.pathname,cookie:new Headers(options.headers).get('cookie')})+'\\n');
  if(url.href==='https://services.readcube.com/authentication/login')return json({user:{id:'fixture'}},{'Set-Cookie':'session=private; Domain=readcube.com; Path=/; Secure; HttpOnly'});
  if(url.href==='https://services.readcube.com/collections')return json({collections:[{id:library,name:null,shared:false,status:'active'}]});
  if(url.href===\`https://sync.readcube.com/collections/\${library}/lists\`)return json({lists:[{id:list,collection_id:library,name:'Protein design',deleted:false,parent_id:null,item_ids:[]}]});
  if(url.origin+url.pathname===\`https://sync.readcube.com/collections/\${library}/lists/\${list}/recommendations\`)return json({results:[{title:'Recommended paper',doi:'10.1234/recommended',publication_date:'2026-09-01'}],total:1});
  if(url.origin+url.pathname==='https://services.readcube.com/articles/search')return json({results:[{title:'Search paper',doi:'10.1234/'+url.searchParams.get('query').length,publication_date:'2026-08-01'}],total:1});
  return new Response('not found',{status:404});
};
`,
  );
  const settings = JSON.parse(fs.readFileSync(new URL("../workflow-settings.example.json", import.meta.url), "utf8"));
  settings.credential_reader = {
    op_binary: path.join(root, "op"),
    security_binary: path.join(root, "security"),
    keychain_service: "example-keychain-entry",
  };
  fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify(settings));
  const output = path.join(root, "out");
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      fake,
      fileURLToPath(new URL("./dimensions-pilot.ts", import.meta.url)),
      "a".repeat(26),
      "b".repeat(26),
      library,
      `protein_design=${list}`,
      "enzyme_kinetics=none",
      "2024-10-05",
      "2026-10-05",
      output,
    ],
    {
      encoding: "utf8",
      env: {
        USER: "example",
        HOME: root,
        PATH: "/usr/bin:/bin",
        READCUBE_WORKFLOW_SETTINGS: path.join(root, "settings.json"),
        FAKE_READCUBE_LOG: log,
      },
    },
  );
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(fs.readFileSync(path.join(output, "candidates.json"), "utf8"));
  assert.ok(
    result.source_runs.filter((r: any) => r.status !== "not_requested").every((r: any) => r.status === "ok"),
    JSON.stringify(result.source_runs),
  );
  assert.deepEqual(result.candidates.map((c: any) => c.title).sort(), [
    "Recommended paper",
    "Search paper",
    "Search paper",
  ]);
  // The topics come from the settings file, each paired with the list argument given under its name.
  assert.deepEqual(
    result.source_runs.map((r: any) => [r.topic, r.source, r.status, r.scope?.list ?? null]),
    [
      ["protein_design", "readcube_dimensions_recommended", "ok", list],
      ["protein_design", "readcube_dimensions_search", "ok", null],
      ["enzyme_kinetics", "readcube_dimensions_recommended", "not_requested", null],
      ["enzyme_kinetics", "readcube_dimensions_search", "ok", null],
    ],
  );
  // The topic without recommendations is named in the run summary, not left as a silent gap.
  assert.deepEqual(JSON.parse(run.stdout).recommendations_not_requested, [
    { topic: "enzyme_kinetics", seed_tag: null },
  ]);
  const requests = fs
    .readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual([...new Set(requests.map((r) => r.host))].sort(), ["services.readcube.com", "sync.readcube.com"]);
  assert.equal(requests[0].path, "/authentication/login");
  assert.equal(requests[0].cookie, null);
  for (const host of ["services.readcube.com", "sync.readcube.com"])
    assert.ok(
      requests.some((r) => r.host === host && r.cookie === "session=private"),
      host,
    );
  assert.ok(requests.slice(1).every((r) => r.cookie === "session=private"));
});
