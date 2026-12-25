// Resolve supplied discovery evidence locally. Never visit a candidate URL.
import { readFileSync, writeFileSync, lstatSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { doi, titleKey } from "./intake-workflow.mjs";
import assert from "node:assert/strict";

function identity(value) {
  assert(typeof value === "string" && value.trim() === value && !/[\s\\]/u.test(value));
  if (!/^https?:\/\//i.test(value)) {
    const id = doi(value);
    assert(id);
    return "doi:" + id;
  }
  const u = new URL(value);
  assert(!u.username && !u.password);
  u.hash = "";
  if (/^(dx\.)?doi\.org$/.test(u.hostname)) {
    assert(!u.port && !u.search);
    const id = doi(decodeURIComponent(u.pathname.slice(1)));
    assert(id);
    return "doi:" + id;
  }
  return u.href;
}

export function resolveCandidate(report, identifier) {
  const wanted = identity(identifier);
  const rows = report.candidates.filter(
    (row) => (row.doi && identity(row.doi) === wanted) || identity(row.url) === wanted,
  );
  assert(rows.length === 1);
  const row = rows[0];
  assert(row.reportedDateGate === "eligible" && titleKey(row.title) && row.sameIdentifiers.length === 0);
  // Check the selected observation's identities even when it was selected by a different URL.
  const keys = (r) => [
    identity(r.url),
    ...(r.doi ? [identity(r.doi)] : []),
    ...(r.arxiv_id ? ["arxiv:" + r.arxiv_id] : []),
  ];
  const selected = new Set(keys(row));
  for (const other of report.candidates) {
    if (other === row) continue;
    assert(titleKey(other.title) !== titleKey(row.title) && !keys(other).some((k) => selected.has(k)));
  }
  assert(report.source_runs.some((r) => r.source === row.source && ["partial", "complete"].includes(r.status)));
  assert(
    typeof row.source_id === "string" && row.source_id && typeof row.url === "string" && /^https?:\/\//i.test(row.url),
  );
  const link = identity(row.url);
  if (row.doi && link.startsWith("doi:")) assert(link === identity(row.doi));
  assert(/^\d{4}-\d{2}-\d{2}$/.test(row.date) && new Date(row.date).toISOString().slice(0, 10) === row.date);
  const tidy = (s) => s.replace(/\s+/gu, " ").trim();
  const fields = { title: tidy(row.title), date: row.date, url: row.url };
  let itemType;
  if (row.source === "arxiv") {
    // The DOI supplied by arXiv may belong to a later publication.
    assert(!row.doi && row.sourceType === "preprint" && row.date_kind === "first_posted");
    assert(link === "https://arxiv.org/abs/" + row.source_id && row.source_id.replace(/v\d+$/, "") === row.arxiv_id);
    itemType = "preprint";
    fields.archiveID = row.source_id;
    fields.repository = "arXiv";
  } else {
    assert(row.date_kind === "published" && row.doi && identity(row.doi).startsWith("doi:"));
    if (row.source === "crossref") {
      assert(
        row.sourceType === "journal-article" &&
          identity(row.source_id) === identity(row.doi) &&
          link === identity(row.doi),
      );
    } else {
      assert(
        row.source === "openalex" && /^https:\/\/openalex\.org\/W\d+$/.test(row.source_id) && row.source_id === link,
      );
      assert(["article", "preprint"].includes(row.sourceType));
    }
    itemType = row.sourceType === "preprint" ? "preprint" : "journalArticle";
    fields.DOI = identity(row.doi).slice(4);
  }
  if (row.abstract && tidy(row.abstract)) fields.abstractNote = tidy(row.abstract);
  if (row.source === "crossref") {
    if (row.sourceVenue?.length) {
      assert(Array.isArray(row.sourceVenue));
      fields.publicationTitle = tidy(row.sourceVenue[0]);
      assert(fields.publicationTitle);
    }
    if (row.sourceAuthors?.length)
      fields.creators = row.sourceAuthors.map((a) => {
        assert(!a["name"] || (!a.family && !a.given));
        if (a.name) {
          assert(tidy(a.name));
          return { creatorType: "author", name: tidy(a.name) };
        }
        assert(typeof a.family === "string" && tidy(a.family));
        return { creatorType: "author", lastName: tidy(a.family), firstName: tidy(a.given ?? "") };
      });
  }
  // Keep raw observations for review. Never guess individual name parts.
  return {
    status: "review_required",
    candidate: row,
    observedAt: report.observedAt,
    action: { kind: "import_article", itemType, fields, evidence: row.source + " " + row.source_id },
  };
}

if (import.meta.main)
  try {
    const [report, selection, out, ...rest] = process.argv.slice(2);
    assert(!rest.length && resolve(out) === out && realpathSync(dirname(out)) === dirname(out));
    const parent = lstatSync(dirname(out));
    assert(parent.uid === process.getuid() && !(parent.mode & 0o077));
    const read = (p) => JSON.parse(readFileSync(p, "utf8"));
    const proposal = resolveCandidate(read(report), read(selection).identifier);
    writeFileSync(out, JSON.stringify(proposal, null, 2), { flag: "wx", mode: 0o600 });
    console.log("Review required. No library or network request.");
  } catch {
    console.error("Unresolved identity, unsupported metadata or unsafe output. Check the original observations.");
    process.exitCode = 1;
  }
