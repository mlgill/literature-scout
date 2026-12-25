// https://api.semanticscholar.org/recommendations/v1/swagger.json
// The caller obtains consent for semanticRequest(config) before calling fetchSemantic.
import { createHash } from "node:crypto";

const endpoint = "https://api.semanticscholar.org/recommendations/v1/papers/";
const fields = "title,externalIds,year,publicationDate,authors,url,abstract";
const paperId = /^[0-9a-f]{40}$/i;
const doi = /^10\.\d{4,9}\/[^\s\\\p{Cc}\p{Cf}]+$/u;
const arxiv = /^(?:\d{4}\.\d{4,5}|[a-z][a-z.\-]*\/\d{7})(?:v[1-9]\d*)?$/i;

function seed(value) {
  if (typeof value === "string" && value.length <= 512 && value.trim() === value) {
    if (paperId.test(value)) return value;
    if (doi.test(value)) return "DOI:" + value;
    const colon = value.indexOf(":");
    const id = value.slice(colon + 1);
    const prefix = value.slice(0, colon).toUpperCase();
    if (prefix === "DOI" && doi.test(id)) return "DOI:" + id;
    if (prefix === "ARXIV" && arxiv.test(id)) return "ArXiv:" + id;
    if (/^[1-9]\d*$/.test(id) && ["PMID", "PMCID", "CORPUSID"].includes(prefix))
      return (prefix === "CORPUSID" ? "CorpusId" : prefix) + ":" + id;
  }
  throw Error("Invalid Semantic Scholar seed");
}

function uniqueKey(value) {
  const id = value.toLowerCase().replace(/^doi:10\.48550\/arxiv\./, "arxiv:");
  return id.startsWith("arxiv:") ? id.replace(/v\d+$/, "") : id;
}

export function semanticRequest(config) {
  if (!config || Object.keys(config).sort().join(",") !== "limit,negative,positive")
    throw Error("Expected only positive, negative and limit");
  const { positive, negative, limit } = config;
  // Scout caps inputs at 500 total. The service caps output at 500.
  if (
    !Array.isArray(positive) ||
    !Array.isArray(negative) ||
    !positive.length ||
    positive.length + negative.length > 500 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 500
  )
    throw Error("Invalid Semantic Scholar limits");
  const positivePaperIds = Array.from(positive, seed),
    negativePaperIds = Array.from(negative, seed);
  const all = [...positivePaperIds, ...negativePaperIds];
  if (new Set(all.map(uniqueKey)).size !== all.length) throw Error("Duplicate or conflicting seed");
  const suffix = "?" + new URLSearchParams({ limit: String(limit), fields });
  if (all.length === 1)
    return { method: "GET", url: endpoint + "forpaper/" + encodeURIComponent(all[0]) + suffix, body: null };
  return { method: "POST", url: endpoint + suffix, body: { positivePaperIds, negativePaperIds } };
}

const text = (value) => typeof value === "string" && value.trim().length > 0;
function publicationDate(date) {
  return (
    typeof date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date
  );
}

function normalize(paper, rank) {
  if (!text(paper?.paperId) || !paperId.test(paper.paperId) || !text(paper.title)) return null;
  const { externalIds: ids, authors, publicationDate: published, year, url, abstract } = paper;
  if (
    (ids != null && (typeof ids !== "object" || Array.isArray(ids))) ||
    (ids?.DOI != null && (!text(ids.DOI) || !doi.test(ids.DOI))) ||
    (ids?.ArXiv != null && (!text(ids.ArXiv) || !arxiv.test(ids.ArXiv))) ||
    (authors != null && (!Array.isArray(authors) || !authors.every((a) => text(a?.name)))) ||
    (published != null && !publicationDate(published)) ||
    (year != null && (!Number.isInteger(year) || year < 1000 || year > 9999))
  )
    return null;
  const row = { rank, id: paper.paperId, title: paper.title, reason: "Semantic Scholar seed recommendation" };
  if (ids?.DOI) row.doi = ids.DOI;
  if (ids?.ArXiv) row.arxiv = ids.ArXiv;
  if (year != null) row.year = String(year);
  if (published != null) row.published = published;
  if (text(abstract)) row.abstract = abstract;
  if (authors?.length) row.authors = authors.map((a) => a.name);
  if (url === "https://www.semanticscholar.org/paper/" + paper.paperId) row.url = url;
  return row;
}

export async function fetchSemantic(config) {
  const { method, url, body } = semanticRequest(config);
  const { limit } = config;
  const failed = (reason) => ({ status: "failed", rows: [], reason });
  try {
    const response = await fetch(url, {
      method,
      redirect: "error",
      credentials: "omit",
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : null,
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return response.status === 429
        ? { status: "rate_limited", rows: [], reason: "HTTP 429" }
        : failed("HTTP " + response.status);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > 8 * 1024 * 1024) return failed("response_too_large");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const inputDigest = createHash("sha256").update(bytes).digest("hex");
    const result = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const papers = result?.recommendedPapers;
    if (!Array.isArray(papers) || papers.length > limit || result.error != null) return failed("invalid_response");
    if (!papers.length) return { status: "empty", rows: [] };
    const rows = [],
      rejected = [];
    for (const [i, paper] of papers.entries()) {
      const row = normalize(paper, i + 1);
      if (row) rows.push(row);
      else rejected.push({ position: i + 1, reason: "invalid_provider_record", evidence: paper });
    }
    if (rows.length !== papers.length)
      return { inputDigest, status: rows.length ? "partial" : "failed", rows, rejected, reason: "invalid_records" };
    return { inputDigest, status: "complete", rows };
  } catch {
    return failed("transport_or_payload_error");
  }
}
