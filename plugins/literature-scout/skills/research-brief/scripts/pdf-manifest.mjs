import { createHash } from "node:crypto";
import { fstatSync, readSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { choice, object, positiveInteger, integer, canonicalJson } from "./contract.mjs";
import { capture, unpack } from "./provider.mjs";

const digest = /^[a-f0-9]{64}$/;
function check(ok) {
  if (!ok) throw Error("Invalid local PDF selection");
}

export function validatePdfReview(request) {
  const plan = request.pdfReview;
  check(request.providerScope);
  object(plan, ["version", "maxBytes", "maxPages", "records"], "pdfReview");
  choice(plan.version, [1], "pdfReview.version");
  positiveInteger(plan.maxBytes, "maxBytes");
  positiveInteger(plan.maxPages, "maxPages");
  check(Array.isArray(plan.records) && plan.records.length <= 50);
  const ids = new Set();
  let pages = 0;
  for (const row of plan.records) {
    check(typeof row?.id === "string" && row.id.trim() && !ids.has(row.id));
    ids.add(row.id);
    if (row.rights !== "local-only") {
      object(row, ["id", "rights"], "omission");
      choice(row.rights, ["missing", "denied", "unreadable", "excluded"], "omission.rights");
      continue;
    }
    object(row, ["id", "rights", "attachment", "sha256", "pages", "pageCount"], "local grant");
    check(typeof row.sha256 === "string" && digest.test(row.sha256));
    check(
      request.providerScope.provider === "zotero"
        ? typeof row.attachment === "string" && /^[A-Z0-9]{8}$/.test(row.attachment)
        : row.attachment === row.sha256,
    );
    positiveInteger(row.pageCount, "pageCount");
    check(Array.isArray(row.pages) && row.pages.length > 0 && new Set(row.pages).size === row.pages.length);
    for (const page of row.pages) {
      positiveInteger(page, "page");
      check(page <= row.pageCount);
    }
    pages += row.pages.length;
  }
  check(
    pages <= plan.maxPages &&
      (request.maxPapers === null || plan.records.filter((r) => r.rights === "local-only").length <= request.maxPapers),
  );
}

// The host opens an approved local original as a regular file, never by a path from the handoff.
// Read only the provider-declared number of bytes and do not change the host's file offset.
function matchBytes(fd, bytes, sha256) {
  const before = fstatSync(fd, { bigint: true });
  check(before.isFile() && before.size === BigInt(bytes));
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(65536);
  for (let pos = 0; pos < bytes;) {
    const count = readSync(fd, buffer, 0, Math.min(buffer.length, bytes - pos), pos);
    check(count > 0);
    if (!pos) check(count >= 5 && buffer.toString("latin1", 0, 5) === "%PDF-");
    hash.update(buffer.subarray(0, count));
    pos += count;
  }
  const after = fstatSync(fd, { bigint: true });
  check(
    ["ino", "dev", "size", "mtimeNs", "ctimeNs"].every((k) => before[k] === after[k]) && hash.digest("hex") === sha256,
  );
}

function project(snapshot, record, grant, receipt) {
  const data = unpack(receipt);
  if (snapshot.provider === "zotero") {
    for (const key of ["contract", "provider", "connection", "library"]) check(data[key] === snapshot[key]);
    check(
      data.use === "local-evidence" &&
        data.parent === record.id &&
        data.parentRevision === record.revision &&
        data.attachment === grant.attachment &&
        data.sha256 === grant.sha256 &&
        typeof data.handle === "string" &&
        digest.test(data.handle),
    );
    integer(data.attachmentRevision, "attachmentRevision");
    if (Number.isSafeInteger(data.index?.totalPages)) check(data.index.totalPages === grant.pageCount);
    return { bytes: data.bytes, handle: data.handle, version: data.attachmentRevision };
  }
  // Use the existing authorized export receipt. Do not export or ask for text.
  check(
    data.libraryId === snapshot.library &&
      data.sourceStable === true &&
      Array.isArray(data.papers) &&
      data.papers.length <= 10,
  );
  const matches = data.papers.filter((p) => p.paperId === record.id);
  check(matches.length === 1 && typeof data.sha256 === "string" && digest.test(data.sha256));
  const paper = matches[0];
  check(
    ["available", "partial"].includes(paper.status) &&
      paper.fileSha256 === grant.sha256 &&
      paper.original.sha256 === grant.sha256 &&
      paper.pageCount === grant.pageCount &&
      typeof paper.sourceFingerprint === "string" &&
      digest.test(paper.sourceFingerprint),
  );
  // export_reading_packet keeps observedAt inside the saved packet, outside the tool receipt.
  return {
    bytes: paper.original.bytes,
    handle: data.sha256,
    version: paper.sourceFingerprint,
    packetStatus: paper.status,
    packetObservedAt: null,
  };
}

export function pdfManifest(request, handoff, pdfHandoff) {
  try {
    const snapshot = capture(request, handoff);
    const { records, maxBytes, maxPages } = request.pdfReview;
    object(pdfHandoff, ["snapshotId", "receipts"], "pdfHandoff");
    check(
      pdfHandoff.snapshotId === snapshot.snapshotId &&
        Array.isArray(pdfHandoff.receipts) &&
        pdfHandoff.receipts.length === records.length &&
        records.length === snapshot.records.length,
    );
    let remaining = maxBytes;
    const entries = records.map((grant, i) => {
      const record = snapshot.records[i],
        receipt = pdfHandoff.receipts[i];
      check(grant.id === record.id);
      if (grant.rights !== "local-only") {
        check(receipt === null);
        return { ...grant, parentRevision: record.revision, status: "unavailable" };
      }
      const source = project(snapshot, record, grant, receipt);
      positiveInteger(source.bytes, "bytes");
      remaining -= source.bytes;
      check(remaining >= 0);
      const partial = grant.pages.length < grant.pageCount || source.packetStatus === "partial";
      return { ...grant, parentRevision: record.revision, ...source, status: partial ? "partial" : "complete" };
    });
    let fd = 3;
    for (const row of entries) if (row.rights === "local-only") matchBytes(fd++, row.bytes, row.sha256);
    const { snapshotId, provider, library, connection, selector, observedAt, requestId } = snapshot;
    return {
      version: 1,
      requestSha256: createHash("sha256").update(canonicalJson(request)).digest("hex"),
      snapshotId,
      requestId,
      provider,
      library,
      connection,
      selector,
      observedAt,
      maxBytes,
      maxPages,
      entries,
    };
  } catch {
    throw Error("PDF review refused. Check approval, scope, original bytes, provider receipt, pages and budget.");
  }
}

export function checkPdfEvidence(request, evidence, handoff, pdfHandoff) {
  const manifest = pdfManifest(request, handoff, pdfHandoff);
  const entries = evidence.pdfManifest.entries.map(({ inspectedPages, ...entry }) => entry);
  check(isDeepStrictEqual({ ...evidence.pdfManifest, entries }, manifest));
  for (const row of evidence.pdfManifest.entries) {
    const paper = evidence.papers.find((p) => p.recordId === row.id);
    const pages = row.inspectedPages;
    check(Array.isArray(pages) && new Set(pages).size === pages.length);
    if (!paper || row.status === "unavailable") check(pages.length === 0);
    if (!paper) continue;
    const { level, sourceFingerprint } = paper.sourceCoverage;
    if (row.status === "unavailable") {
      check(["metadata-only", "unavailable"].includes(level) && paper.locations.every((l) => l.physicalPage === null));
      continue;
    }
    check(level === "full-text" && sourceFingerprint?.kind === "sha256" && sourceFingerprint.value === row.sha256);
    check(
      pages.length > 0 &&
        pages.every((page) => row.pages.includes(page)) &&
        paper.locations.every((l) => pages.includes(l.physicalPage)),
    );
  }
}
