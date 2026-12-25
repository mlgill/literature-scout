import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { mkdtempSync, realpathSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { discover } from "./multi-discovery.mjs";

function run(t, sources) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "scout-discover-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (name) => join(dir, name);
  function save(name, v) {
    writeFileSync(path(name), typeof v === "string" ? v : JSON.stringify(v));
    return path(name);
  }
  function read(name) {
    return JSON.parse(readFileSync(path(name), "utf8"));
  }
  const config = { sources, basis: "published", from: "2024-01-01", through: "2025-06-30", limit: 5 };
  return {
    path,
    save,
    read,
    config,
    preview: () => discover(["preview", save("config", config), dir]),
    screen: (...args) => discover(["run", path("config"), dir, ...args]),
  };
}

test("a changed seed, reused approval or missing consent cannot disclose library identifiers", async (t) => {
  let sent = false;
  t.mock.method(globalThis, "fetch", async () => {
    sent = true;
    throw Error("not authorized");
  });
  const disabled = run(t, {});
  await disabled.preview();
  assert.equal((await disabled.screen()).status, "not_configured");
  const sources = { semanticScholar: { positive: ["ArXiv:2401.12345"], negative: [], limit: 3 }, researchRabbit: null };
  const a = run(t, sources);
  await a.preview();
  const token = a.read("preview.json").approval;
  const b = run(t, sources);
  await b.preview();
  await assert.rejects(b.screen("--approve", token));
  sources.semanticScholar.positive[0] = "ArXiv:2401.12346";
  a.save("config", a.config);
  await assert.rejects(a.screen("--approve", token));
  assert.deepEqual(
    (await b.screen()).sources.map((s) => s.status),
    ["unavailable", "approval_required"],
  );
  assert(!sent);
});

test("one ranked work retains the three sources and only the selected version reaches reviewed intake", async (t) => {
  const local = run(t, { semanticScholar: { positive: ["ArXiv:2401.12345"], negative: [], limit: 5 } });
  const row = {
    title: "Orbit model",
    source: "readcube_dimensions_search",
    topic: "Orbits",
    provider_id: "abc",
    date: "2024-06-01",
    date_kind: "published",
    doi: "10.1234/Orbit",
  };
  const nested = JSON.parse("[".repeat(1000) + "0" + "]".repeat(1000));
  local.config.sources.readcube = {
    file: local.save("candidates.json", {
      observed_at: "2024-07-03T10:00:00Z",
      source_runs: [{ source: row.source, topic: row.topic, status: "ok", count: 3 }],
      candidates: [row, { ...row, provider_id: "bad", date: 2024 }, { ...row, title: nested }],
    }),
  };
  local.config.sources.researchRabbit = {
    format: "csv",
    file: local.save(
      "papers.csv",
      "Title,DOI,Publication date,Revision date,Year,Authors\nOld work,10.1234/old,2020-01-01,2024-12-23,,\nOrbit model,https://doi.org/10.1234/orbit,2024-06-01,,,\nOrbit model,10.1234/orbit,2024-06-01,,,\nYear only,,,,2025,\nUnidentified,,,,2024,Fixture\nUnidentified,,,,2024,Fixture\n",
    ),
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    assert(!url.includes("Orbit"));
    return Response.json({
      recommendedPapers: [
        {
          title: "Orbit model",
          externalIds: { DOI: "10.1234/orbit" },
          paperId: "a".repeat(40),
          publicationDate: "2024-06-01",
          abstract: "A bounded orbit.",
        },
        {
          title: "Archive",
          externalIds: { ArXiv: "2412.12345v1" },
          paperId: "b".repeat(40),
          publicationDate: "2024-12-02",
        },
        {
          title: "Archive",
          externalIds: { DOI: "10.48550/arXiv.2412.12345v2" },
          paperId: "c".repeat(40),
          publicationDate: "2024-12-02",
        },
        { title: nested },
      ],
    });
  });
  await local.preview();
  const cmd = ["--approve", local.read("preview.json").approval];
  const receipt = await local.screen(...cmd);
  const report = local.read("report.json");
  assert.equal(receipt.status, "partial");
  const [bad] = report.sources.find((s) => s.name === "readcube").rejected;
  assert.equal(bad.position, 2);
  assert.equal(bad.evidence.published, 2024);
  for (const [name, position] of [
    ["readcube", 3],
    ["semanticScholar", 4],
  ]) {
    const source = report.sources.find((s) => s.name === name);
    assert(
      source.inputDigest &&
        source.rejected.some((r) => r.position === position && r.evidenceOmitted && !("evidence" in r)),
    );
  }
  assert.equal(report.groups.length, 5);
  const [top] = report.groups;
  assert.equal(top.observations.length, 4);
  assert.deepEqual(top.ranks, { readcube: 1, researchRabbit: 2, semanticScholar: 1 });
  assert.equal(top.score, 1 / 61 + 1 / 62 + 1 / 61);
  assert.equal(report.selected.length, 2);
  assert.equal(report.groups.find((g) => g.day === "2020-01-01").gate, "outside");
  assert.equal(report.groups.find((g) => g.year === "2025").gate, "unknown");
  const conflict = report.groups.find((g) => g.conflicts.includes("related_versions"));
  const review = {
    reportHash: receipt.reportHash,
    itemType: "journalArticle",
    version: "journal",
    citation: "Fixture source",
    observation: conflict.observations[0].observation,
  };
  const project = () =>
    discover(["handoff", local.path("report.json"), local.save("decision", review), local.path("vetted")]);
  await assert.rejects(project());
  review.observation = top.observations.find((x) => x.source === "semanticScholar").observation;
  await project();
  const handoff = local.read("vetted");
  assert.equal(handoff.kind, "vetted");
  assert.equal(handoff.fields.DOI, "10.1234/orbit");
  assert.equal(handoff.fields.abstractNote, "A bounded orbit.");
  await assert.rejects(local.screen(...cmd));
});

test("a failed source does not hide a recent revision or turn a handoff into live access", async (t) => {
  const a = run(t, {});
  a.config.sources.researchRabbit = {
    format: "ris",
    file: a.save("one.ris", "TY  - JOUR\nTI  - A\nPY  - 2024/02//\nER  -\n"),
  };
  await a.preview();
  assert.equal((await a.screen()).selected, 1);
  assert.deepEqual(a.read("report.json").groups[0].period, ["2024-02-01", "2024-02-29"]);
  const b = run(t, { readcube: { file: a.path("missing") } });
  b.config.basis = "revised";
  b.config.sources.researchRabbit = {
    format: "csv",
    file: b.save("papers.csv", "Title,Year,Revision Date\nA,2017,2025-01-01\nB,2025,\n"),
  };
  await b.preview();
  const receipt = await b.screen();
  assert.equal(receipt.status, "partial");
  assert.equal(receipt.selected, 1);
  assert.equal(b.read("report.json").groups.find((g) => g.gate === "eligible").observations[0].year, "2017");
});

test("a detection window cannot hide conflicting publications or discard a valid neighboring work", async (t) => {
  const a = run(t, {});
  Object.assign(a.config, { from: "2000-01-01", through: "2099-12-31", basis: "detected" });
  const record = (title, doi, dates) => ["TY  - JOUR", "TI  - " + title, "DO  - " + doi, dates, "ER  -"].join("\n");
  a.config.sources.researchRabbit = {
    format: "ris",
    file: a.save(
      "mixed.ris",
      [
        record("One", "10.1234/a", "PY  - 2024\nY1  - 2023"),
        record("Two", "10.1234/b", "PY  - 2024"),
        record("Two", "10.1234/b", "PY  - 2023"),
        record("Three", "10.1234/c", "UR  - https://doi.org/10.1234/d"),
        record("Four", "10.1234/e", "PY  - 2024"),
      ].join("\n"),
    ),
  };
  await a.preview();
  const receipt = await a.screen();
  const report = a.read("report.json");
  assert.equal(receipt.status, "partial");
  assert.deepEqual(
    report.sources[0].rejected.map((r) => r.position),
    [1, 4],
  );
  assert.equal(report.groups.find((g) => g.observations[0].title === "Two").gate, "review");
  assert.deepEqual(report.selected, [
    report.groups.find((g) => g.observations[0].title === "Four").observations[0].observation,
  ]);
});
