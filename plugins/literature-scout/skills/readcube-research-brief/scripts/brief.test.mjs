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
