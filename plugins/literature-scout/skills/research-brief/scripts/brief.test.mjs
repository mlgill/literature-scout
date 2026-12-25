import { createHash } from "node:crypto";
import { openSync, closeSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, writeFile, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { validateRequest } from "./request.mjs";
import { validateEvidence, briefStatus } from "./evidence.mjs";
import { buildBrief, writeBrief } from "./render.mjs";
import { canonicalJson } from "./contract.mjs";

const requestFixture = JSON.parse(await readFile(new URL("../assets/example-request.json", import.meta.url), "utf8"));
const evidenceFixture = JSON.parse(await readFile(new URL("../assets/example-evidence.json", import.meta.url), "utf8"));
const fixtures = () => ({ request: structuredClone(requestFixture), evidence: structuredClone(evidenceFixture) });
const receipt = () => ({
  method: "Synthetic readback",
  reference: "/private/synthetic-receipt.json",
  checkedAt: "2026-01-15T12:00:00Z",
});
const verified = () => ({ status: "verified", detail: null, verification: receipt(), cost: null });

test("fixture validates without mutation and keeps partial access visible", () => {
  const { request, evidence } = fixtures();
  const original = canonicalJson({ request, evidence });
  assert.equal(validateRequest(request), request);
  assert.equal(validateEvidence(request, evidence), evidence);
  assert.equal(briefStatus(evidence), "partial");
  assert.equal(canonicalJson({ request, evidence }), original);
});

test("requests that would write outside their stated scope are rejected", async (t) => {
  const cases = [
    [
      "missing library scope",
      (r) => {
        r.libraryId = null;
      },
      /library/,
    ],
    [
      "existing import",
      (r) => {
        r.sourceMode = "existing";
        r.importNew = true;
      },
      /existing-only/,
    ],
    [
      "reading marker without imports",
      (r) => {
        r.readingList = { action: "add", tag: "reading-list" };
      },
      /requires importNew/,
    ],
  ];
  for (const [name, mutate, error] of cases)
    await t.test(name, () => {
      const { request } = fixtures();
      mutate(request);
      assert.throws(() => validateRequest(request), error);
    });
});

test("purchase permission is explicit and optional bounds remain null", () => {
  const { request } = fixtures();
  request.purchasing = {
    mode: "authorized",
    authorization: "User authorized quoted acquisition for selected records",
    currency: null,
    maxPerArticle: null,
    maxTotal: null,
    maxArticles: null,
  };
  validateRequest(request);
  request.purchasing.maxTotal = 20;
  assert.throws(() => validateRequest(request), /currency/);
  request.purchasing.currency = "USD";
  validateRequest(request);
  request.purchasing.authorization = null;
  assert.throws(() => validateRequest(request), /nonempty/);
});

test("evidence that overstates what was read or cited is rejected", async (t) => {
  const cases = [
    [
      "dangling observation",
      (e) => {
        e.claims[0].citations[0].observationIds = ["missing"];
      },
      /dangling observation/,
    ],
    [
      "uncited claim",
      (e) => {
        e.claims[0].citations = [];
      },
      /nonempty array/,
    ],
    [
      "unsupported metadata interpretation",
      (e) => {
        e.papers[0].sourceCoverage.level = "metadata-only";
      },
      /cannot support/,
    ],
    [
      "abstract without limitation",
      (e) => {
        e.papers[1].limitations = [];
      },
      /explicit limitation/,
    ],
    [
      "unselected record",
      (e) => {
        e.papers[0].recordId = "other-record";
      },
      /outside selected/,
    ],
    [
      "partial called complete",
      (e) => {
        e.coverage.discovery.status = "complete";
      },
      /complete coverage/,
    ],
  ];
  for (const [name, mutate, error] of cases)
    await t.test(name, () => {
      const { request, evidence } = fixtures();
      mutate(evidence);
      assert.throws(() => validateEvidence(request, evidence), error);
    });
});

test("unsafe URLs are rejected in every link-bearing field", () => {
  for (const value of ["javascript:alert(1)", "file:///private/data", "https://user:secret@example.org"]) {
    for (const field of ["sourceUrl", "pdfUrl", "location", "fingerprint"]) {
      const { request, evidence } = fixtures();
      if (field === "location") evidence.papers[0].locations[0].url = value;
      else if (field === "fingerprint")
        evidence.papers[0].sourceCoverage.sourceFingerprint = { kind: "version-url", value };
      else evidence.papers[0][field] = value;
      assert.throws(() => validateEvidence(request, evidence), /URL|HTTPS|HTTP/);
    }
  }
});

test("verification and acquisition status cannot be invented from a requested action", () => {
  const { request, evidence } = fixtures();
  request.attachPdf = true;
  // A new discovery is eligible for an attachment only when saving it is authorized.
  request.importNew = true;
  evidence.papers[1].outcomes.import = { status: "pending", detail: null, verification: null, cost: null };
  assert.throws(() => validateEvidence(request, evidence), /requested operation/);
  for (const paper of evidence.papers)
    paper.outcomes.pdfAttachment = { status: "pending", detail: null, verification: null, cost: null };
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), "partial");
  evidence.papers[0].outcomes.pdfAttachment.status = "verified";
  assert.throws(() => validateEvidence(request, evidence), /verification/);
  evidence.papers[0].outcomes.pdfAttachment.verification = receipt();
  validateEvidence(request, evidence);
  evidence.papers[1].outcomes.pdfAttachment = verified();
  assert.throws(() => validateEvidence(request, evidence), /recordId/);
});

test("both-mode library writes apply to saved records while no-import discoveries remain untouched", () => {
  const { request, evidence } = fixtures();
  request.tagsToAdd = ["synthetic-topic"];
  request.destinationList = { id: "synthetic-destination" };
  request.attachPdf = true;
  for (const operation of ["tags", "destinationList", "pdfAttachment"])
    evidence.papers[0].outcomes[operation] = verified();
  evidence.coverage.discovery.status = "complete";
  evidence.coverage.discovery.matchedCount = 1;
  evidence.papers[1].sourceCoverage.level = "full-text";
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), "complete");
  assert.equal(request.importNew, false);
  for (const operation of ["import", "tags", "destinationList", "pdfAttachment", "readingList"]) {
    assert.equal(evidence.papers[1].outcomes[operation].status, "not-requested");
    const altered = structuredClone(evidence);
    altered.papers[1].outcomes[operation] = { status: "pending", detail: null, verification: null, cost: null };
    assert.throws(() => validateEvidence(request, altered), /outside the resolved request/);
  }
});

test("uncertain imports remain partial and do not claim newly imported records", () => {
  const { request, evidence } = fixtures();
  request.importNew = true;
  evidence.papers[1].libraryStatus = "uncertain";
  evidence.papers[1].outcomes.import = {
    status: "uncertain",
    detail: "Response lost; reconcile before retry.",
    verification: null,
    cost: null,
  };
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), "partial");
  evidence.papers[1].libraryStatus = "newly-imported";
  evidence.papers[1].recordId = "new-record";
  assert.throws(() => validateEvidence(request, evidence), /requires verified import/);
});

test("verified new imports require resulting identity and can carry an explicit reading marker", () => {
  const { request, evidence } = fixtures();
  request.importNew = true;
  request.readingList = { action: "add", tag: "reading-list" };
  const paper = evidence.papers[1];
  paper.libraryStatus = "newly-imported";
  paper.recordId = "synthetic-new-record";
  paper.outcomes.import = verified();
  paper.outcomes.readingList = verified();
  validateEvidence(request, evidence);
  const html = buildBrief(request, evidence)["brief.html"];
  assert.ok(!html.includes("/private/synthetic-receipt.json"));
  assert.ok(html.includes("Synthetic readback"));
});

test("verified purchase costs respect each specified cap and exact currency", () => {
  const { request, evidence } = fixtures();
  request.purchasing = {
    mode: "authorized",
    authorization: "Synthetic explicit permission",
    currency: "USD",
    maxPerArticle: 10,
    maxTotal: 15,
    maxArticles: 2,
  };
  for (const paper of evidence.papers)
    paper.outcomes.purchase = { ...verified(), cost: { amount: 7.5, currency: "USD" } };
  validateEvidence(request, evidence);
  request.purchasing.maxArticles = 1;
  assert.throws(() => validateEvidence(request, evidence), /maxArticles/);
  request.purchasing.maxArticles = 2;
  request.purchasing.maxTotal = 14;
  assert.throws(() => validateEvidence(request, evidence), /maxTotal/);
  request.purchasing.maxTotal = 15;
  evidence.papers[0].outcomes.purchase.cost.amount = 11;
  assert.throws(() => validateEvidence(request, evidence), /per-article/);
  evidence.papers[0].outcomes.purchase.cost.amount = 5;
  evidence.papers[0].outcomes.purchase.cost.currency = "EUR";
  assert.throws(() => validateEvidence(request, evidence), /currency/);
});

test("complete is bounded by coverage and source access, empty never becomes complete", () => {
  const { request, evidence } = fixtures();
  evidence.coverage.discovery.status = "complete";
  evidence.coverage.discovery.matchedCount = 1;
  evidence.papers[1].sourceCoverage.level = "full-text";
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), "complete");
  evidence.papers[1].sourceCoverage.level = "abstract-only";
  assert.equal(briefStatus(evidence), "partial");
  evidence.papers = [];
  evidence.claims = [];
  evidence.examples = [];
  evidence.synthesis = [];
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), "empty");
  assert.match(buildBrief(request, evidence)["brief.html"], /No included evidence/);
  evidence.coverage.discovery.status = "failed";
  evidence.coverage.discovery.detail = "Synthetic service failure; result absence is not established.";
  validateEvidence(request, evidence);
  assert.equal(briefStatus(evidence), "partial");
});

test("untrusted text stays escaped and every HTML fragment resolves uniquely", () => {
  const { request, evidence } = fixtures();
  const hostile = "<img src=x onerror=\"alert(1)\"></style><script>alert(2)</script> & 'quoted'";
  evidence.title = hostile;
  evidence.papers[0].title = hostile;
  evidence.papers[0].observations[0].text = hostile;
  evidence.papers[0].sourceUrl = 'https://example.org/?q=" onmouseover="alert(3)';
  assert.throws(() => buildBrief(request, evidence), /whitespace/);
  evidence.papers[0].sourceUrl = 'https://example.org/?q="onmouseover="alert(3)';
  const files = buildBrief(request, evidence);
  assert.ok(!files["brief.html"].includes(hostile));
  assert.match(files["brief.html"], /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.ok(files["brief.txt"].includes(hostile));
  assert.equal((files["brief.html"].match(/<script>/gu) || []).length, 1);
  const ids = [...files["brief.html"].matchAll(/\bid="([^"]+)"/gu)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const match of files["brief.html"].matchAll(/href="#([^"]+)"/gu))
    assert.ok(ids.includes(match[1]), `missing anchor ${match[1]}`);
});

test("exclusive output refuses files, populated/empty directories and symlinks without changes", async (t) => {
  const temporary = await mkdtemp(join(tmpdir(), "readcube-brief-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const { request, evidence } = fixtures();
  const output = join(temporary, "result");
  await writeBrief(request, evidence, output);
  const before = await readFile(join(output, "brief.html"), "utf8");
  await assert.rejects(writeBrief(request, evidence, output), { code: "EEXIST" });
  assert.equal(await readFile(join(output, "brief.html"), "utf8"), before);
  assert.deepEqual((await readdir(output)).sort(), ["brief.html", "brief.json", "brief.txt", "manifest.json"]);
  const empty = join(temporary, "empty");
  await mkdir(empty);
  await assert.rejects(writeBrief(request, evidence, empty), { code: "EEXIST" });
  assert.deepEqual(await readdir(empty), []);
  const file = join(temporary, "file");
  await writeFile(file, "preserve");
  await assert.rejects(writeBrief(request, evidence, file), { code: "EEXIST" });
  assert.equal(await readFile(file, "utf8"), "preserve");
  const alias = join(temporary, "alias");
  await symlink(empty, alias);
  await assert.rejects(writeBrief(request, evidence, alias), { code: "EEXIST" });
  assert.deepEqual(await readdir(empty), []);
  const invalid = join(temporary, "invalid");
  evidence.claims[0].citations = [];
  await assert.rejects(writeBrief(request, evidence, invalid), /nonempty array/);
  assert.ok(!(await readdir(temporary)).includes("invalid"));
});

test("CLI validates, renders and fails strictly on malformed input and repeated flags", async (t) => {
  const temporary = await mkdtemp(join(tmpdir(), "readcube-brief-cli-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("./brief.mjs", import.meta.url));
  const requestPath = fileURLToPath(new URL("../assets/example-request.json", import.meta.url));
  const evidencePath = fileURLToPath(new URL("../assets/example-evidence.json", import.meta.url));
  const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  assert.equal(run(["validate-request", "--request", requestPath]).status, 0);
  assert.equal(run(["validate-evidence", "--request", requestPath, "--evidence", evidencePath]).status, 0);
  assert.equal(
    run(["render", "--request", requestPath, "--evidence", evidencePath, "--out", join(temporary, "brief")]).status,
    0,
  );
  assert.notEqual(
    run(["render", "--request", requestPath, "--evidence", evidencePath, "--out", join(temporary, "brief")]).status,
    0,
  );
  assert.notEqual(run(["validate-request", "--request", requestPath, "--request", requestPath]).status, 0);
  assert.notEqual(run(["validate-request", "--request"]).status, 0);
  assert.notEqual(run(["not-a-command"]).status, 0);
  const invalid = join(temporary, "invalid.json");
  await writeFile(invalid, "{");
  assert.notEqual(run(["validate-request", "--request", invalid]).status, 0);
});

test("brief CLI keeps distinct same-DOI records and refuses stale, partial or substituted library evidence", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "scout-scope-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { request, evidence } = fixtures();
  const result = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
  const run = async (handoff, name, render = false) => {
    for (const [key, value] of Object.entries({ request, handoff, evidence }))
      await writeFile(join(dir, key), JSON.stringify(value));
    return spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./brief.mjs", import.meta.url)),
        ...(render ? ["render", "--evidence", "evidence"] : ["snapshot"]),
        "--request",
        "request",
        "--handoff",
        "handoff",
        "--out",
        name,
      ],
      { cwd: dir, encoding: "utf8" },
    );
  };
  const ids = ["ABCD2345", "EFGH2345"];
  const scope = { contract: 1, provider: "zotero", connection: "lab" };
  const observedAt = new Date().toISOString();
  Object.assign(request, {
    providerScope: { ...scope, notBefore: observedAt },
    libraryId: "users/0",
    sourceMode: "existing",
    selection: { type: "records", recordIds: ids },
  });
  const local = { ...scope, library: request.libraryId };
  const records = ids.map((id, i) => ({
    id,
    revision: i + 1,
    title: evidence.papers[0].title,
    doi: "10.0000/example",
  }));
  const snapshot = {
    ...local,
    selector: { kind: "records", ids },
    observedAt,
    libraryVersion: 2,
    complete: true,
    records,
  };
  const handoff = {
    capabilities: result({ ...local, writes: false, operations: ["records", "collection", "search"] }),
    snapshot: result(snapshot),
  };
  const captured = await run(handoff, "frozen");
  assert.equal(captured.status, 0, captured.stderr);
  const frozen = JSON.parse(await readFile(join(dir, "frozen"), "utf8"));
  assert.deepEqual(
    frozen.records.map((row) => row.id),
    ids,
  );
  for (const change of [
    { connection: "other" },
    { complete: false },
    { observedAt: "2000-01-01T00:00:00Z" },
    { records: records.slice().reverse() },
  ]) {
    assert.equal((await run({ ...handoff, snapshot: result({ ...snapshot, ...change }) }, "refused")).status, 1);
    assert.ok(!(await readdir(dir)).includes("refused"));
  }
  Object.assign(evidence, {
    papers: [{ ...evidence.papers[0], recordId: ids[0] }],
    claims: [],
    examples: [],
    synthesis: [],
    summary: null,
  });
  evidence.coverage.library = {
    status: "complete",
    matchedCount: 2,
    screenedCount: 2,
    detail: null,
    recordIds: ids,
    snapshot: frozen.snapshotId,
  };
  evidence.coverage.discovery = {
    status: "not-requested",
    matchedCount: null,
    screenedCount: 0,
    detail: null,
    queries: [],
  };
  const rendered = await run(handoff, "printed", true);
  assert.equal(rendered.status, 0, rendered.stderr);
  evidence.papers[0].title = "Another paper";
  assert.equal((await run(handoff, "wrong-title", true)).status, 1);
  evidence.papers[0].title = records[0].title;
  const altered = { ...handoff, snapshot: result({ ...snapshot, libraryVersion: 3 }) };
  assert.equal((await run(altered, "swapped", true)).status, 1);
  assert.ok(!(await readdir(dir)).includes("swapped"));
  request.providerScope.provider = "readcube";
  request.libraryId = "sample";
  const rc = {
    connection: "lab",
    capabilities: result({ connected: true, version: "0.16.1", implemented: ["get_status", "get_paper"] }),
    observedAt,
    papers: records.map((row) =>
      result({
        id: row.id,
        collection_id: "sample",
        deleted: false,
        article: { title: row.title },
        ext_ids: { doi: row.doi },
        user_data: { notes: "private note" },
        files: [],
        list_ids: [],
      }),
    ),
  };
  const saved = await run(rc, "second");
  assert.equal(saved.status, 0, saved.stderr);
  const second = await readFile(join(dir, "second"), "utf8");
  assert.doesNotMatch(second, /private note/);
  assert.deepEqual(
    JSON.parse(second).records.map((row) => row.id),
    ids,
  );
  assert.equal((await run(rc, "cross-provider", true)).status, 1);
  assert.ok(!(await readdir(dir)).includes("cross-provider"));
  request.selection = { type: "list", id: "reading" };
  const scan = {
    observationTime: observedAt,
    libraryId: "sample",
    filters: {
      listIds: ["reading"],
      tags: [],
      author: null,
      year: null,
      journal: null,
      rating: null,
      readState: null,
      hasFiles: null,
      hasPdf: null,
      hasAnnotations: null,
    },
    complete: true,
    scanComplete: true,
    resultsTruncated: false,
    unknownRecordIds: [],
    matchingCount: 2,
    inspectedRecords: 2,
    sourceTotal: 2,
    results: records.map((row) => ({
      id: row.id,
      libraryId: "sample",
      listIds: ["reading"],
      article: { title: row.title },
      identifiers: { doi: row.doi },
    })),
  };
  const list = {
    connection: "lab",
    capabilities: result({
      connected: true,
      version: "0.16.1",
      implemented: ["get_status", "list_lists", "search_library"],
    }),
    lists: result([{ id: "reading", collection_id: "sample", deleted: false }]),
    search: result(scan),
  };
  const savedList = await run(list, "list");
  assert.equal(savedList.status, 0, savedList.stderr);
  assert.equal((await run({ ...list, search: result({ ...scan, inspectedRecords: 0 }) }, "impossible")).status, 1);
});

test("the PDF brief refuses changed bytes, invalidated handles and uninspected pages and preserves unavailable records", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "brief-pdf-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { request, evidence } = fixtures();
  const bytes = Buffer.from("%PDF-1.7\nSynthetic bytes, no actual text extraction\n%%EOF\n");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const descriptor = join(dir, "original.pdf");
  await writeFile(descriptor, bytes);
  const observedAt = new Date().toISOString();
  const ids = ["PAPR2345", "OTHR2345"];
  const scope = { contract: 1, provider: "zotero", connection: "lab", library: "users/0" };
  const records = ids.map((id, i) => ({ id, title: evidence.papers[i].title, doi: null, revision: 2 }));
  const result = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
  Object.assign(request, {
    providerScope: { contract: 1, provider: "zotero", connection: "lab", notBefore: observedAt },
    libraryId: scope.library,
    sourceMode: "existing",
    selection: { type: "records", recordIds: ids },
    pdfReview: {
      version: 1,
      maxBytes: bytes.length,
      maxPages: 1,
      records: [
        { id: ids[0], sha256, attachment: "FILE2345", rights: "local-only", pages: [3], pageCount: 4 },
        { id: ids[1], rights: "denied" },
      ],
    },
  });
  let handoff = {
    capabilities: result({ ...scope, writes: false, operations: ["records", "collection", "search"] }),
    snapshot: result({
      ...scope,
      selector: { kind: "records", ids },
      observedAt,
      libraryVersion: 3,
      complete: true,
      records,
    }),
  };
  const receipt = {
    ...scope,
    parent: ids[0],
    parentRevision: 2,
    attachment: "FILE2345",
    attachmentRevision: 3,
    sha256,
    bytes: bytes.length,
    handle: "a".repeat(64),
    use: "local-evidence",
    index: { status: "partial", indexedPages: 1, totalPages: 4 },
    annotations: "not_requested",
  };
  const proof = { snapshotId: null, receipts: [result(receipt), null] };
  async function run(command, out) {
    for (const [file, data] of Object.entries({ request, handoff, evidence, proof }))
      await writeFile(join(dir, file), JSON.stringify(data));
    const fd = openSync(descriptor, "r");
    try {
      return spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("./brief.mjs", import.meta.url)),
          command,
          "--request",
          "request",
          "--handoff",
          "handoff",
          ...(command === "snapshot" ? [] : ["--pdf-handoff", "proof"]),
          ...(command === "render" ? ["--evidence", "evidence"] : []),
          "--out",
          out,
        ],
        { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe", fd] },
      );
    } finally {
      closeSync(fd);
    }
  }
  async function capture(name) {
    const res = await run("snapshot", name);
    assert.equal(res.status, 0, res.stderr);
    proof.snapshotId = JSON.parse(await readFile(join(dir, name), "utf8")).snapshotId;
  }
  await capture("frozen");
  const check = await run("pdf-manifest", "manifest");
  assert.equal(check.status, 0, check.stderr);
  evidence.pdfManifest = JSON.parse(await readFile(join(dir, "manifest"), "utf8"));
  evidence.pdfManifest.entries[0].inspectedPages = [3];
  evidence.pdfManifest.entries[1].inspectedPages = [];
  evidence.papers.length = 1;
  const paper = evidence.papers[0];
  paper.recordId = ids[0];
  paper.sourceCoverage.sourceFingerprint = { kind: "sha256", value: sha256 };
  evidence.claims[0].citations.length = 1;
  evidence.coverage.library = {
    status: "complete",
    matchedCount: 2,
    screenedCount: 2,
    detail: null,
    recordIds: ids,
    snapshot: proof.snapshotId,
  };
  evidence.coverage.discovery = {
    status: "not-requested",
    matchedCount: null,
    screenedCount: 0,
    detail: null,
    queries: [],
  };
  const good = await run("render", "brief");
  assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(good.stdout).status, "partial");
  const report = JSON.parse(await readFile(join(dir, "brief", "brief.json"), "utf8"));
  assert.equal(report.evidence.papers[0].locations[0].physicalPage, 3);
  assert.equal(report.evidence.pdfManifest.entries[1].rights, "denied");
  paper.locations[0].physicalPage = 2;
  assert.equal((await run("render", "bad")).status, 1);
  paper.locations[0].physicalPage = 3;
  proof.receipts[0] = result({ ...receipt, handle: "b".repeat(64) });
  assert.equal((await run("render", "bad")).status, 1);
  proof.receipts[0] = result({ ...receipt, parent: ids[1] });
  assert.equal((await run("pdf-manifest", "bad")).status, 1);
  proof.receipts[0] = result(receipt);
  request.pdfReview.maxBytes--;
  assert.equal((await run("pdf-manifest", "bad")).status, 1);
  request.pdfReview.maxBytes++;
  await writeFile(descriptor, bytes.toString().replace("Synthetic", "Different"));
  assert.equal((await run("render", "bad")).status, 1);
  assert.ok(!(await readdir(dir)).includes("bad"));
  await writeFile(descriptor, bytes);
  request.libraryId = "sample";
  request.providerScope.provider = "readcube";
  request.pdfReview.records[0].attachment = sha256;
  handoff = {
    connection: "lab",
    observedAt,
    capabilities: result({ version: "0.16.1", connected: true, implemented: ["get_status", "get_paper"] }),
    papers: records.map((r) =>
      result({ id: r.id, collection_id: "sample", deleted: false, article: { title: r.title }, ext_ids: {} }),
    ),
  };
  await capture("rc-snapshot");
  // A historical export receipt has no observation time. The selection was observed separately.
  proof.receipts[0] = result({
    libraryId: "sample",
    sourceStable: true,
    complete: true,
    sha256: "c".repeat(64),
    papers: [
      {
        paperId: ids[0],
        fileSha256: sha256,
        sourceFingerprint: "d".repeat(64),
        status: "available",
        original: { bytes: bytes.length, sha256, path: "paper-1.pdf" },
        pageCount: 4,
      },
    ],
  });
  const rc = await run("pdf-manifest", "rc-manifest");
  assert.equal(rc.status, 0, rc.stderr);
  const rcManifest = await readFile(join(dir, "rc-manifest"), "utf8");
  assert.doesNotMatch(rcManifest, /paper-1.pdf/);
  const entry = JSON.parse(rcManifest).entries[0];
  assert.equal(entry.status, "partial");
  assert.equal(entry.packetObservedAt, null);
  evidence.pdfManifest = JSON.parse(rcManifest);
  evidence.pdfManifest.entries[0].inspectedPages = [3];
  evidence.pdfManifest.entries[1].inspectedPages = [];
  evidence.coverage.library.snapshot = proof.snapshotId;
  const historical = await run("render", "rc-brief");
  assert.equal(historical.status, 0, historical.stderr);
  assert.equal(JSON.parse(historical.stdout).status, "partial");
});

test("Zotero snapshots and briefs accept a write-capable server while still requiring boolean writes", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "scout-writes-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { request, evidence } = fixtures();
  const result = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
  const observedAt = new Date().toISOString();
  const ids = ["ABCD2345"];
  const scope = { contract: 1, provider: "zotero", connection: "lab", library: "users/0" };
  Object.assign(request, {
    providerScope: { contract: 1, provider: "zotero", connection: "lab", notBefore: observedAt },
    libraryId: scope.library,
    sourceMode: "existing",
    selection: { type: "records", recordIds: ids },
  });
  const records = [{ id: ids[0], revision: 1, title: evidence.papers[0].title, doi: null }];
  const snapshot = {
    ...scope,
    selector: { kind: "records", ids },
    observedAt,
    libraryVersion: 1,
    complete: true,
    records,
  };
  const run = async (writes, name, render = false) => {
    const handoff = {
      capabilities: result({ ...scope, writes, operations: ["records"] }),
      snapshot: result(snapshot),
    };
    for (const [key, value] of Object.entries({ request, handoff, evidence }))
      await writeFile(join(dir, key), JSON.stringify(value));
    return spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./brief.mjs", import.meta.url)),
        ...(render ? ["render", "--evidence", "evidence"] : ["snapshot"]),
        "--request",
        "request",
        "--handoff",
        "handoff",
        "--out",
        name,
      ],
      { cwd: dir, encoding: "utf8" },
    );
  };
  const captured = await run(true, "frozen");
  assert.equal(captured.status, 0, captured.stderr);
  const frozen = JSON.parse(await readFile(join(dir, "frozen"), "utf8"));
  Object.assign(evidence, {
    papers: [{ ...evidence.papers[0], recordId: ids[0] }],
    claims: [],
    examples: [],
    synthesis: [],
    summary: null,
  });
  evidence.coverage.library = {
    status: "complete",
    matchedCount: 1,
    screenedCount: 1,
    detail: null,
    recordIds: ids,
    snapshot: frozen.snapshotId,
  };
  evidence.coverage.discovery = {
    status: "not-requested",
    matchedCount: null,
    screenedCount: 0,
    detail: null,
    queries: [],
  };
  assert.equal((await run(true, "printed", true)).status, 0);
  assert.equal((await run("false", "non-boolean")).status, 1);
  assert.ok(!(await readdir(dir)).includes("non-boolean"));
});
