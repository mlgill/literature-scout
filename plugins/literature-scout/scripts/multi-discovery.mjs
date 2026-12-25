#!/usr/bin/env node
// A one-off screening report. No library client, saved interests or provider fallback.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { lstatSync, realpathSync, readFileSync, writeFileSync } from "node:fs";
import { doi, arxiv, titleKey } from "../skills/discovery-intake/scripts/intake-workflow.mjs";
import { validateMetadata } from "../skills/discovery-intake/scripts/zotero-review.mjs";
import { parseRabbit } from "./rabbit-export.mjs";
import { semanticRequest, fetchSemantic } from "./semantic-recommend.mjs";

const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const line = (s) => typeof s === "string" && !!s.trim();
function exact(obj, keys) {
  assert(obj && Object.getPrototypeOf(obj) === Object.prototype);
  assert.deepEqual(Object.keys(obj).sort(), keys.split(" ").sort());
}
const date = (s) =>
  typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
function input(path, maxBytes) {
  assert(realpathSync.native(path) === path);
  const stat = lstatSync(path);
  assert(stat.isFile() && stat.size <= maxBytes);
  return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
}
function save(path, result) {
  const parent = dirname(path);
  assert(realpathSync.native(parent) === parent);
  const info = lstatSync(parent);
  assert(info.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o077));
  for (let dir = parent; dir !== dirname(dir); dir = dirname(dir))
    assert(!lstatSync(join(dir, ".git"), { throwIfNoEntry: false }));
  writeFileSync(path, JSON.stringify(result) + "\n", { mode: 0o600, flag: "wx", flush: true });
}

function readcube(batch) {
  assert(
    Array.isArray(batch.candidates) &&
      batch.candidates.length <= 500 &&
      Array.isArray(batch.source_runs) &&
      batch.source_runs.length &&
      batch.source_runs.length <= 500,
  );
  // The existing collector emits UTC timestamps. Never infer a detection day from a year.
  const stamp = batch.observed_at;
  assert(
    line(stamp) &&
      /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/.test(stamp) &&
      date(stamp.slice(0, 10)),
  );
  const runs = batch.source_runs.map(({ source, topic, status, count }) => {
    assert(["readcube_dimensions_search", "readcube_dimensions_recommended"].includes(source) && line(topic));
    assert(["ok", "error", "not_requested"].includes(status));
    const matches = batch.candidates.filter((c) => c.topic === topic && c.source === source);
    assert(status === "not_requested" ? matches.length === 0 : matches.length === count);
    return { source, topic, status, count: matches.length };
  });
  const rows = batch.candidates.map((c) => {
    const matched = runs.filter((r) => r.topic === c.topic && r.source === c.source);
    assert(matched.length === 1 && matched[0].status !== "not_requested");
    return {
      title: c.title,
      id: c.provider_id,
      doi: c.doi,
      arxiv: c.arxiv_id,
      published: c.date_kind === "published" ? c.date : null,
      year: c.year,
      month: c.month,
      abstract: c.abstract,
      url: c.url,
      detected: batch.observed_at,
      reason: c.topic,
      channel: c.source,
    };
  });
  const status = runs.some((r) => r.status === "error")
    ? rows.length
      ? "partial"
      : "failed"
    : runs.every((r) => r.status === "not_requested")
      ? "unavailable"
      : rows.length
        ? "complete"
        : "empty";
  return { status, rows, runs };
}

function preview(config, runId, run) {
  exact(config, "sources from through basis limit");
  const { sources, from, through, basis, limit } = config;
  assert(date(from) && date(through) && from <= through && ["published", "revised", "detected"].includes(basis));
  assert(Number.isSafeInteger(limit) && limit >= 1 && limit <= 1500);
  assert(sources && Object.getPrototypeOf(sources) === Object.prototype);
  const enabled = Object.keys(sources).sort();
  assert(enabled.every((k) => ["readcube", "researchRabbit", "semanticScholar"].includes(k)));
  let outbound = null,
    problem = null;
  if (sources.semanticScholar != null) {
    try {
      exact(sources.semanticScholar, "positive negative limit");
      outbound = semanticRequest(sources.semanticScholar);
    } catch {
      problem = "invalid_seeds_or_limit";
    }
  }
  assert(line(runId));
  const plan = {
    runId,
    directoryHash: sha(run),
    enabled,
    from,
    through,
    basis,
    limit,
    configHash: sha(config),
    outbound,
    problem,
  };
  return { ...plan, approval: outbound ? sha(plan) : null };
}

async function collect(source, settings, plan, approved) {
  if (settings === null) return { status: "unavailable", reason: "input_required", rows: [] };
  if (source === "semanticScholar") {
    if (!plan.outbound) return { status: "failed", reason: "invalid_seeds_or_limit", rows: [] };
    if (!approved) return { status: "approval_required", rows: [] };
    return fetchSemantic(settings);
  }
  exact(settings, source === "readcube" ? "file" : "format file");
  const raw = input(settings.file, 5 * 1024 * 1024);
  let result;
  if (source === "researchRabbit") {
    assert(["csv", "bibtex", "ris"].includes(settings.format));
    const rows = parseRabbit(settings.format, raw);
    assert(rows.length <= 500);
    result = { rows, status: rows.length ? "complete" : "empty", format: settings.format };
  } else result = readcube(JSON.parse(raw));
  return { ...result, inputDigest: sha(raw) };
}

function observe(source, row, index, observedAt, origin) {
  assert(titleKey(row.title));
  for (const value of [row.id, row.url, row.abstract, row.doi, row.arxiv])
    assert(value == null || typeof value === "string");
  assert(row.month == null || typeof row.month === "string" || Number.isInteger(row.month));
  const url = row.url ? new URL(row.url) : null;
  if (url)
    assert(
      typeof row.url === "string" &&
        !/[\s\\]/u.test(row.url) &&
        ["http:", "https:"].includes(url.protocol) &&
        !url.username &&
        !url.password,
    );
  if (url && /^(dx\.)?doi\.org$/.test(url.hostname)) assert(!url.search && !url.hash && !url.port && doi(url.href));
  const linked = url && /^(dx\.)?doi\.org$/.test(url.hostname) ? doi(url.origin + url.pathname) : null;
  const d = row.doi ? doi(row.doi) : linked;
  if (row.doi || linked) assert(d && (!linked || d === linked) && !/[\s\\]/.test(d));
  const archive = d?.startsWith("10.48550/arxiv.") ? d.slice("10.48550/arxiv.".length) : null;
  const abs = url?.hostname === "arxiv.org" && url.pathname.startsWith("/abs/") ? url.pathname.slice(5) : null;
  if (archive !== null) assert(arxiv(archive));
  const ids = [row.arxiv, abs, archive].filter(Boolean);
  const a = ids.length ? arxiv(ids[0]) : null;
  if (ids.length) assert(a && ids.every((id) => arxiv(id) === a));
  const versions = [...new Set(ids.map((id) => id.trim().match(/v(\d+)$/i)?.[1]).filter(Boolean))];
  assert(versions.length <= 1 && !versions[0]?.startsWith("0"));
  const year = row.year == null ? null : String(row.year);
  if (year !== null) assert((typeof row.year === "string" || Number.isInteger(row.year)) && /^\d{4}$/.test(year));
  for (const value of [row.published, row.revised])
    if (value != null) assert(typeof value === "string" && (date(value) || /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(value)));
  let published = row.published ?? null;
  if (row.month != null && row.month !== "") {
    const month = String(row.month).padStart(2, "0");
    assert(/^(0[1-9]|1[0-2])$/.test(month));
    if (published?.length === 4) published += "-" + month;
    else if (published) assert(published.slice(5, 7) === month);
    else if (year) published = year + "-" + month;
  }
  const rank = source === "semanticScholar" ? row.rank : index + 1;
  assert(Number.isSafeInteger(rank) && rank > 0);
  const observed = {
    ...row,
    reportedDoi: row.doi,
    reportedArxiv: row.arxiv,
    source,
    rank,
    order: source === "semanticScholar" ? "provider" : "handoff",
    origin,
    doi: d,
    arxiv: a,
    arxivVersion: versions[0] ?? null,
    year,
    published,
    revised: row.revised ?? null,
    detected: new Date(row.detected ?? observedAt).toISOString(),
    reason: row.reason ?? (source === "semanticScholar" ? "recommended for reviewed seeds" : "selected export"),
  };
  return { ...observed, observation: sha(observed) };
}

// Keep all original observations. Strong IDs can link versions, never splice metadata.
function interval(value) {
  if (value.length === 4) return [value + "-01-01", value + "-12-31"];
  if (value.length === 7) {
    const d = new Date(value + "-01T00:00:00Z");
    d.setUTCMonth(d.getUTCMonth() + 1, 0);
    return [value + "-01", d.toISOString().slice(0, 10)];
  }
  return [value, value];
}
function group(rows, plan) {
  const strong = new Map(),
    weak = new Map();
  const roots = rows.map((_, i) => i);
  function root(i) {
    while (roots[i] !== i) i = roots[i];
    return i;
  }
  function link(i, j) {
    roots[root(i)] = root(j);
  }
  rows.forEach((r, i) => {
    const ids = [];
    if (r.doi) ids.push("doi:" + r.doi);
    if (r.arxiv) ids.push("arxiv:" + r.arxiv);
    if (line(r.id)) ids.push(r.source + ":" + r.id);
    for (const key of ids) {
      if (strong.has(key)) link(i, strong.get(key));
      strong.set(key, i);
    }
    const title = titleKey(r.title);
    if (!weak.has(title)) weak.set(title, []);
    weak.get(title).push(i);
  });
  // Title-only collisions are evidence for review. Fold metadata duplicates only
  // with matching year and first author and no competing persistent identity.
  for (const indices of weak.values()) {
    const byMetadata = new Map();
    for (const i of indices) {
      const r = rows[i],
        author = titleKey(r.authors?.[0]),
        year = r.year || r.published?.slice(0, 4);
      if (!year || !author) continue;
      const key = year + ":" + author;
      if (!byMetadata.has(key)) byMetadata.set(key, []);
      byMetadata.get(key).push(i);
    }
    for (const same of byMetadata.values()) {
      const anchored = new Set(same.filter((i) => rows[i].doi || rows[i].arxiv || rows[i].id).map(root));
      if (anchored.size <= 1) for (const i of same) link(i, same[0]);
    }
  }
  const groups = new Map();
  rows.forEach((r, i) => {
    const k = root(i);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });
  return [...groups]
    .map(([k, observations]) => {
      const values = (f) => [...new Set(observations.map(f).filter(Boolean))];
      const conflicts = [];
      if (
        values((r) => r.doi).length > 1 ||
        values((r) => r.arxiv).length > 1 ||
        values((r) => r.arxivVersion).length > 1
      )
        conflicts.push("related_versions");
      if (
        values((r) => titleKey(r.title)).length > 1 ||
        observations.some((r) => weak.get(titleKey(r.title)).some((i) => root(i) !== k))
      )
        conflicts.push("title_collision");
      // Publication evidence must intersect even for revision and detection screens.
      const publications = values((r) => r.published)
        .concat(values((r) => r.year))
        .sort();
      const mostPrecise = publications.at(-1);
      if (publications.some((p) => !mostPrecise.startsWith(p))) conflicts.push("publication_date");
      const periods = (
        plan.basis === "published" ? [mostPrecise].filter(Boolean) : values((r) => r[plan.basis]?.slice(0, 10))
      ).map(interval);
      const first = periods
          .map((p) => p[0])
          .sort()
          .at(-1),
        last = periods
          .map((p) => p[1])
          .sort()
          .at(-1);
      const day = first === last ? first : null;
      const year = plan.basis === "published" ? (mostPrecise?.slice(0, 4) ?? null) : null;
      const gate = conflicts.length
        ? "review"
        : !first
          ? "unknown"
          : last < plan.from || first > plan.through
            ? "outside"
            : first >= plan.from && last <= plan.through
              ? "eligible"
              : "unknown";
      const ranks = {};
      for (const r of observations) if (!ranks[r.source] || r.rank < ranks[r.source]) ranks[r.source] = r.rank;
      const score = Object.values(ranks).reduce((sum, n) => sum + 1 / (60 + n), 0);
      return {
        gate,
        conflicts,
        day: day ?? null,
        year,
        period: first ? [first, last] : null,
        ranks,
        score,
        observations,
      };
    })
    .sort((a, b) => b.score - a.score);
}

// Even a malformed nested record must not prevent saving the other results.
// Retain its position, reason and source fingerprint if the raw evidence is too large.
function boundedRejection(rejection) {
  function shallow(value, levels) {
    if (value === null || typeof value !== "object") return true;
    return levels > 0 && Object.values(value).every((v) => shallow(v, levels - 1));
  }
  const { evidence, ...diagnostic } = rejection;
  if (evidence !== undefined && shallow(evidence, 6) && Buffer.byteLength(JSON.stringify(evidence)) <= 65536)
    return rejection;
  return { ...diagnostic, evidenceOmitted: true };
}

// No provider can contribute more than once to a work's reciprocal rank.
async function screen(config, plan, approved) {
  const observedAt = new Date().toISOString(),
    sources = [],
    rows = [];
  for (const name of plan.enabled) {
    try {
      const { rows: found, ...summary } = await collect(name, config.sources[name], plan, approved);
      const origin = summary.inputDigest ?? plan.approval;
      const rejected = [],
        observations = [];
      for (const [i, r] of found.entries()) {
        try {
          observations.push(observe(name, r, i, observedAt, origin));
        } catch {
          rejected.push({
            position: r?.rank ?? i + 1,
            reason: r?.invalidFields ? "invalid_or_conflicting_fields" : "invalid_identity_or_date",
            evidence: r,
          });
        }
      }
      const accepted = observations.length;
      if (summary.rejected) rejected.push(...summary.rejected);
      const invalid = rejected.length;
      if (invalid) summary.status = accepted ? "partial" : "failed";
      sources.push({ name, ...summary, accepted, invalid, rejected: rejected.map(boundedRejection) });
      for (const observation of observations) rows.push(observation);
    } catch {
      sources.push({ name, status: "failed", reason: "invalid_or_unavailable_input", accepted: 0 });
    }
  }
  const groups = group(rows, plan);
  const selected = groups.filter((g) => g.gate === "eligible").slice(0, plan.limit);
  const status = !sources.length
    ? "not_configured"
    : sources.every((s) => ["complete", "empty"].includes(s.status))
      ? rows.length
        ? "complete"
        : "empty"
      : rows.length
        ? "partial"
        : "unavailable";
  return {
    status,
    observedAt,
    plan,
    sources,
    groups,
    selected: selected.map((g) => g.observations[0].observation),
    scoring: "sum of 1/(60 + best position) per source. Handoff order is not a provider relevance score.",
    destination: null,
  };
}

// Project ONE reviewed observation to the existing vetted intake format, never merge versions.
function handoff(report, review) {
  exact(review, "reportHash observation itemType version citation");
  assert(sha(report) === review.reportHash && line(review.version) && line(review.citation));
  const group = report.groups.find((g) => g.observations.some((r) => r.observation === review.observation));
  assert(group?.gate === "eligible" && report.selected.includes(group.observations[0].observation));
  const { observation, ...row } = group.observations.find((r) => r.observation === review.observation);
  assert(observation === sha(row));
  const { itemType, version } = review;
  const fields = { title: row.title.replace(/\s+/gu, " ").trim() };
  if (row.published || row.year) fields.date = row.published || row.year;
  if (row.doi) fields.DOI = row.doi;
  if (row.arxiv && itemType === "preprint") {
    assert(!row.doi || row.doi.startsWith("10.48550/arxiv."));
    fields.archiveID = row.arxiv + (row.arxivVersion ? "v" + row.arxivVersion : "");
    fields.repository = "arXiv";
    fields.url = "https://arxiv.org/abs/" + fields.archiveID;
  } else {
    if (itemType === "journalArticle") assert(!row.doi?.startsWith("10.48550/arxiv.") && (!row.arxiv || row.doi));
    if (row.doi) fields.url = "https://doi.org/" + encodeURIComponent(row.doi).replaceAll("%2F", "/");
    else if (row.url) fields.url = row.url;
  }
  assert(fields.DOI || fields.url);
  if (line(row.abstract)) fields.abstractNote = row.abstract.replace(/\s+/gu, " ").trim();
  const citation = row.source + " #" + row.rank + " " + observation + " " + review.citation;
  validateMetadata({ kind: "import_article", itemType, fields, evidence: citation + " / " + version });
  return { kind: "vetted", observedAt: report.observedAt, citation, version, itemType, fields };
}

const json = (path) => JSON.parse(input(path, 1024 * 1024));
export async function discover(argv, stage) {
  const [command, path, run, ...rest] = argv;
  if (command === "handoff") {
    assert(rest.length === 1);
    stage?.("selection and report verification");
    const report = JSON.parse(input(path, 128 * 1024 * 1024));
    const vetted = handoff(report, json(run));
    stage?.("private handoff output");
    save(rest[0], vetted);
    return { status: "review_required" };
  }
  const config = json(path === "@configured" ? process.env.SCOUT_DISCOVERY_CONFIG : path);
  const plan = preview(config, command === "preview" ? randomUUID() : json(join(run, "preview.json")).runId, run);
  if (command === "preview") {
    assert(!rest.length);
    stage?.("private preview output");
    save(join(run, "preview.json"), plan);
    return {
      status: plan.enabled.length ? "preview" : "not_configured",
      enabled: plan.enabled,
      approvalRequired: !!plan.outbound,
      problem: plan.problem,
    };
  }
  assert(command === "run");
  stage?.("approval and preview comparison");
  const approved = rest.length === 2 && rest[0] === "--approve" && plan.approval !== null && rest[1] === plan.approval;
  assert(approved || rest.length === 0);
  assert.deepEqual(json(join(run, "preview.json")), plan);
  stage?.("one-use private run directory");
  assert(!lstatSync(join(run, "report.json"), { throwIfNoEntry: false }));
  save(join(run, "started.json"), { approved, at: new Date().toISOString(), configHash: plan.configHash });
  stage?.("source processing or report output", approved);
  const report = await screen(config, plan, approved);
  save(join(run, "report.json"), report);
  return {
    status: report.status,
    reportHash: sha(report),
    sources: report.sources.map(({ name, status, accepted }) => ({ name, status, accepted })),
    groups: report.groups.length,
    selected: report.selected.length,
  };
}
if (import.meta.main) {
  let phase = "configuration and canonical paths",
    possible = false;
  try {
    console.log(
      JSON.stringify(
        await discover(process.argv.slice(2), (label, sending) => {
          phase = label;
          possible = sending === true;
        }),
      ),
    );
  } catch {
    console.error(
      "Discovery stopped during " +
        phase +
        ". " +
        (possible
          ? "A request may have been sent. Never automatically replay."
          : "Use absolute canonical paths and new output in an owner-only directory."),
    );
    process.exitCode = 1;
  }
}
