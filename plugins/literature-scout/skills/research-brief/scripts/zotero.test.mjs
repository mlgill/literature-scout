import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { localBrief } from "./zotero.mjs";

// A stand-in for the installed reader. It answers the same stdio calls with one synthetic paper.
const READER = `
const scope = { contract: 1, provider: "zotero", connection: "fixture", library: "users/0" };
const pdf = { pageCount: 2, sha256: "b".repeat(64), handle: "a".repeat(64), native: [], embedded: [], otherTypes: [] };
const tools = () => ({
  library_capabilities: { writes: false, operations: ["records"] },
  library_snapshot: {
    observedAt: new Date().toISOString(),
    libraryVersion: 8,
    complete: true,
    records: [{ id: "PAPR2345", revision: 5, title: "A synthetic example", doi: null }],
  },
  library_paper: {
    complete: true,
    tags: [],
    notes: [],
    metadata: { title: "A synthetic example" },
    files: [{ id: "FILE2345", revision: 6, title: "Original", stored: true, pdf: true }],
  },
  library_pages: { ...pdf, complete: true, text: "Seasonal migration occurs in spring." },
  library_marks: { ...pdf, complete: true },
  library_pdf: { sha256: pdf.sha256 },
});
require("node:readline")
  .createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const result =
      method === "initialize"
        ? { protocolVersion: params.protocolVersion, serverInfo: { name: "zotero-mcp" }, capabilities: { tools: {} } }
        : { content: [{ type: "text", text: JSON.stringify({ ...scope, ...params.arguments, ...tools()[params.name] }) }] };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
  });
`;

test("The zotero command writes an owner-only brief to any new absolute directory outside Git", async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "scout-home-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(join(home, ".local/share/zotero-mcp"), { recursive: true });
  await writeFile(join(home, ".local/share/zotero-mcp/reader.cjs"), READER);
  await mkdir(join(home, "briefs"), { mode: 0o755 });
  await mkdir(join(home, "checkout/.git"), { recursive: true });
  const run = (out) =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, "brief.mjs"), "zotero", "--record", "PAPR2345", "--pages", "1", "--out", out],
      { cwd: home, env: { HOME: home }, encoding: "utf8" },
    );
  // An ordinary directory outside ~/.local/state, with an ordinary parent.
  const out = join(home, "briefs/paper");
  const ok = run(out);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), {
    status: "partial",
    papers: 1,
    pdfs: 1,
    claims: 1,
    scannedPages: 1,
    matchingNotes: 0,
  });
  assert.equal((await stat(out)).mode & 0o077, 0);
  assert.match(await readFile(join(out, "brief.html"), "utf8"), /Seasonal migration/);
  // A relative path, an existing directory and a Git worktree stop before the reader starts.
  for (const refused of ["briefs/relative", out, join(home, "checkout/paper")]) {
    const r = run(refused);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /use-new-absolute-output-directory-outside-git/);
  }
  await assert.rejects(stat(join(home, "checkout/paper")), { code: "ENOENT" });
});

test("A collection brief separates article notes, page text and highlights and cannot cite a swapped file", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "scout-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const args = ["--collection", "LIST2345", "--pages", "2", "--find", "migration", "--out"];
  const scope = { contract: 1, connection: "fixture", provider: "zotero", library: "users/0" };
  const page = {
    text: "Seasonal migration occurs in spring.",
    pageCount: 9,
    otherTypes: [],
    handle: "a".repeat(64),
    sha256: "b".repeat(64),
    native: [{ page: 2, id: "MARK2345", revision: 7, type: "highlight", text: "spring", comment: "verify" }],
    embedded: [{ page: 2, quads: [1, 2, 3, 4, 5, 6, 7, 8], comment: null }],
  };
  let changed = false,
    edited = false;
  async function call(name, input) {
    const tools = {
      library_capabilities: { writes: false, operations: ["collection"] },
      library_snapshot: {
        ...input,
        observedAt: new Date().toISOString(),
        libraryVersion: 8,
        complete: true,
        records: [{ id: "ITEM2345", revision: 5, title: "A synthetic example", doi: null }],
      },
      library_paper: {
        ...input,
        complete: true,
        tags: ["Birds"],
        metadata: {
          title: "A synthetic example",
          creators: [
            { creatorType: "author", name: "J. Doe" },
            { creatorType: "author", name: "J. Doe" },
          ],
        },
        notes: [{ id: "NOTE2345", revision: 5, html: "<p>North &amp; south</p>" }],
        files: [
          { id: "SUPP2345", revision: 3, title: "Short", stored: true, pdf: true },
          { id: "FILE2345", revision: 6, title: "Original", stored: true, pdf: true },
        ],
      },
      library_marks: {
        ...input,
        ...page,
        native: edited ? [] : page.native,
        pageCount: input.attachment === "SUPP2345" ? 1 : page.pageCount,
        complete: true,
      },
      library_pages: { ...input, ...page, complete: true },
      library_pdf: { ...input, sha256: changed ? "c".repeat(64) : page.sha256 },
    };
    return { content: [{ type: "text", text: JSON.stringify({ ...scope, ...tools[name] }) }] };
  }
  const duplicate = join(root, "duplicate");
  await assert.rejects(localBrief(["--collection=BADK2345", ...args, duplicate], call));
  await assert.rejects(readFile(join(duplicate, "brief.html")), { code: "ENOENT" });
  const dest = join(root, "ok");
  assert.equal((await localBrief([...args, dest], call)).status, "partial");
  const { evidence } = JSON.parse(await readFile(join(dest, "brief.json")));
  assert.equal(evidence.claims.length, 1);
  assert.deepEqual(evidence.papers[0].authors, ["J. Doe", "J. Doe"]);
  assert.ok(evidence.papers[0].limitations.some((s) => s.includes("Short") && s.includes("no page")));
  assert.match(evidence.claims[0].text, /Seasonal migration/);
  const locations = evidence.papers[0].locations;
  assert.equal(locations.find((l) => l.label.includes("NOTE2345")).physicalPage, null);
  assert.equal(locations.find((l) => l.label.includes("MARK2345")).physicalPage, 2);
  const observations = evidence.papers[0].observations;
  assert.ok(observations.some((x) => x.text === "spring"));
  assert.ok(observations.some((x) => x.text === "verify"));
  assert.match(await readFile(join(dest, "brief.html"), "utf8"), /embedded mark/i);
  for (const [name, text] of [
    ["scan", ""],
    ["miss", "Autumn."],
  ]) {
    page.text = text;
    const dir = join(root, name);
    assert.equal((await localBrief([...args, dir], call)).claims, 0);
    const { evidence } = JSON.parse(await readFile(join(dir, "brief.json")));
    assert.deepEqual(evidence.papers[0].observations, []);
    assert.ok(evidence.papers[0].locations.some((l) => l.physicalPage === null && l.label.includes("North & south")));
  }
  edited = true;
  await assert.rejects(localBrief([...args, join(root, "changed-mark")], call));
  edited = false;
  changed = true;
  const bad = join(root, "bad");
  await assert.rejects(localBrief([...args, bad], call));
  await assert.rejects(readFile(join(bad, "brief.html")), { code: "ENOENT" });
});

test("Filtered briefs locate a late passage and a note without turning index gaps or drift into negative evidence", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "scout-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const args = [
    "--match",
    "any",
    "--filter",
    "text=migration",
    "--filter",
    "note=migration",
    "--find",
    "migration",
    "--out",
  ];
  const records = ["PAPR2345", "PAPR2346"].map((id) => ({ id, revision: 5, title: "Paper " + id, doi: null }));
  const pdf = {
    sha256: "b".repeat(64),
    handle: "c".repeat(64),
    pageCount: 3,
    native: [],
    embedded: [],
    otherTypes: [],
    complete: true,
  };
  let indexDigest = "a".repeat(64),
    changeIndex = false,
    missing = false;
  async function call(tool, input) {
    const first = input.parent === records[0].id;
    const tools = {
      library_capabilities: { writes: false, operations: ["records", "search"] },
      library_search:
        input.filters?.[0].field === "year"
          ? {
              rows: [],
              total: 0,
              next: null,
              complete: true,
              libraryVersion: 8,
              coverage: {
                status: "complete",
                papers: 2,
                unsupported: 0,
                pdfs: 0,
                withoutPdf: 0,
                indexed: 0,
                partial: 0,
                unavailable: 0,
              },
            }
          : input.filters?.[0].field === "title"
            ? {
                rows: records.map((r) => ({ ...r, matched: ["title"] })),
                total: 2,
                next: null,
                complete: true,
                libraryVersion: 8,
                coverage: {
                  status: "complete",
                  papers: 2,
                  unsupported: 0,
                  pdfs: 0,
                  withoutPdf: 0,
                  indexed: 0,
                  partial: 0,
                  unavailable: 0,
                },
              }
            : {
                rows: missing
                  ? []
                  : records.map((r, i) => ({ ...r, type: "journalArticle", matched: [i ? "note" : "text"] })),
                libraryVersion: 8,
                total: missing ? 0 : 2,
                next: null,
                indexDigest,
                complete: false,
                coverage: {
                  status: "partial",
                  papers: 2,
                  unsupported: 0,
                  pdfs: 1,
                  withoutPdf: 1,
                  indexed: 1,
                  partial: 0,
                  unavailable: 0,
                },
              },
      library_snapshot: {
        ...input,
        records: input.selector?.ids.map((id) => records.find((r) => r.id === id)),
        libraryVersion: 8,
        complete: true,
        observedAt: new Date().toISOString(),
      },
      library_paper: {
        ...input,
        complete: true,
        metadata: { title: "Paper " + input.parent },
        tags: [],
        notes: first ? [] : [{ id: "NOTE2345", revision: 3, html: "<p>Mi<strong>gra</strong>tion patterns</p>" }],
        files: first ? [{ id: "FILE2345", stored: true, pdf: true, revision: 4 }] : [],
      },
      library_pages: { ...input, ...pdf, text: input.page === 3 ? "Fall migration" : "Introduction" },
      library_marks: { ...input, ...pdf },
      library_pdf: { ...input, sha256: pdf.sha256 },
    };
    if (changeIndex && tool === "library_pages") indexDigest = "d".repeat(64);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            contract: 1,
            provider: "zotero",
            connection: "fixture",
            library: "users/0",
            ...tools[tool],
          }),
        },
      ],
    };
  }
  const out = join(root, "results");
  const report = await localBrief([...args, out], call);
  assert.equal(report.searchCoverage, "partial");
  assert.equal(report.matchingNotes, 1);
  const { evidence } = JSON.parse(await readFile(join(out, "brief.json")));
  assert.equal(evidence.claims.length, 1);
  assert.equal(evidence.papers[0].locations[0].physicalPage, 3);
  assert.equal(evidence.papers[1].locations[0].physicalPage, null);
  const other = join(root, "ordered");
  await localBrief(["--record", "PAPR2346", "--record", "PAPR2345", "--pages", "1", "--out", other], call);
  assert.deepEqual(
    JSON.parse(await readFile(join(other, "brief.json"))).evidence.papers.map((p) => p.recordId),
    ["PAPR2346", "PAPR2345"],
  );
  const complete = await localBrief(
    ["--filter", "title=Paper", "--match", "all", "--pages", "1", "--out", join(root, "metadata")],
    call,
  );
  assert.equal(complete.searchCoverage, "complete");
  assert.equal(complete.papers, 2);
  changeIndex = true;
  const stale = join(root, "stale");
  await assert.rejects(localBrief([...args, stale], call));
  await assert.rejects(readFile(join(stale, "brief.json")), { code: "ENOENT" });
  missing = true;
  const absent = await localBrief(["--filter", "year=1802", "--match", "all", "--pages", "1", "--out", stale], call);
  assert.equal(absent.status, "empty");
  const missed = await localBrief([...args, stale], call);
  assert.equal(missed.status, "partial");
  assert.equal(missed.output, false);
});

test("The zotero command works through a direct server.mjs wrapper with writes enabled", async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), "scout-direct-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const server = join(home, "server.mjs");
  const storage = join(home, "storage");
  const journal = join(home, "journal");
  await mkdir(join(home, ".local/share/zotero-mcp"), { recursive: true });
  await mkdir(storage, { recursive: true });
  await mkdir(journal, { mode: 0o700 });
  await mkdir(join(home, "briefs"), { mode: 0o755 });
  const serverSource = `
import { createInterface } from "node:readline";
const args = process.argv.slice(2);
if (
  args[0] !== "--local-read" ||
  args[1] !== "fixture" ||
  args[2] !== "--pdf-root" ||
  args[4] !== "536870912" ||
  args[5] !== "--papers" ||
  args[6] !== "--agent-writes"
) {
  process.exit(2);
}
const scope = { contract: 1, provider: "zotero", connection: "fixture", library: "users/0" };
const pdf = { pageCount: 2, sha256: "b".repeat(64), handle: "a".repeat(64), native: [], embedded: [], otherTypes: [] };
const tools = () => ({
  library_capabilities: { writes: true, operations: ["records"] },
  library_snapshot: {
    observedAt: new Date().toISOString(),
    libraryVersion: 8,
    complete: true,
    records: [{ id: "PAPR2345", revision: 5, title: "A synthetic example", doi: null }],
  },
  library_paper: {
    complete: true,
    tags: [],
    notes: [],
    metadata: { title: "A synthetic example" },
    files: [{ id: "FILE2345", revision: 6, title: "Original", stored: true, pdf: true }],
  },
  library_pages: { ...pdf, complete: true, text: "Seasonal migration occurs in spring." },
  library_marks: { ...pdf, complete: true },
  library_pdf: { sha256: pdf.sha256 },
});
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "notifications/initialized") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }) + "\\n");
    return;
  }
  if (id === undefined) return;
  if (method === "tools/call" && !Object.hasOwn(tools(), params.name)) process.exit(3);
  const result =
    method === "initialize"
      ? { protocolVersion: params.protocolVersion, serverInfo: { name: "zotero-mcp" }, capabilities: { tools: {} } }
      : { content: [{ type: "text", text: JSON.stringify({ ...scope, ...params.arguments, ...tools()[params.name] }) }] };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
});
`;
  const wrapper = `const { spawn } = require("node:child_process");
const child = spawn(
  process.execPath,
  [
    ${JSON.stringify(server)},
    "--local-read",
    "fixture",
    "--pdf-root",
    ${JSON.stringify(storage)},
    "536870912",
    "--papers",
    "--agent-writes",
    ${JSON.stringify(journal)},
  ],
  { stdio: "inherit" },
);
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
`;
  await writeFile(server, serverSource);
  await writeFile(join(home, ".local/share/zotero-mcp/reader.cjs"), wrapper);
  const out = join(home, "briefs/direct");
  const ok = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "brief.mjs"), "zotero", "--record", "PAPR2345", "--pages", "1", "--out", out],
    { cwd: home, env: { HOME: home }, encoding: "utf8" },
  );
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).claims, 1);
  const badCaps = async () => ({
    content: [
      {
        type: "text",
        text: JSON.stringify({
          contract: 1,
          provider: "zotero",
          connection: "fixture",
          library: "users/0",
          writes: "false",
          operations: ["records"],
        }),
      },
    ],
  });
  const bad = join(home, "briefs/bad");
  await assert.rejects(localBrief(["--record", "PAPR2345", "--pages", "1", "--out", bad], badCaps));
});
