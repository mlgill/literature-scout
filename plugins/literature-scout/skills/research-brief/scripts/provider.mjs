import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { boolean, canonicalJson, choice, integer, nullable, object, strings, text, timestamp } from "./contract.mjs";

const localKey = /^[A-Z0-9]{8}$/;
const token = /^[A-Za-z0-9_-]{1,128}$/;
function requireMatch(condition) {
  if (!condition) throw new Error("Missing or incompatible provider capability, scope or coverage");
}

export function validateScope(request) {
  const scope = request.providerScope;
  object(scope, ["contract", "provider", "connection", "notBefore"], "providerScope");
  choice(scope.contract, [1], "providerScope.contract");
  choice(scope.provider, ["readcube", "zotero"], "providerScope.provider");
  text(scope.connection, "providerScope.connection");
  timestamp(scope.notBefore, "providerScope.notBefore");
  requireMatch(token.test(scope.connection) && Date.parse(scope.notBefore) <= Date.now());
  const { selection, libraryId } = request;
  requireMatch(
    request.sourceMode === "existing" &&
      request.purchasing.mode === "forbid" &&
      !request.attachPdf &&
      !request.tagsToAdd.length &&
      request.destinationList === null,
  );
  choice(selection.type, ["records", "list"], "selection.type");
  const ids = selection.type === "records" ? selection.recordIds : [selection.id];
  const local = scope.provider === "zotero";
  requireMatch(local ? libraryId === "users/0" : token.test(libraryId));
  requireMatch(ids.length <= 50 && ids.every((id) => (local ? localKey : token).test(id)));
}

// Only tool result envelopes from this session. Never print a provider error or raw result.
export function unpack(result) {
  requireMatch(
    (!Object.hasOwn(result, "isError") || result.isError === false) &&
      Array.isArray(result.content) &&
      result.content.length === 1 &&
      result.content[0].type === "text" &&
      typeof result.content[0].text === "string" &&
      !Object.hasOwn(result, "structuredContent"),
  );
  return JSON.parse(result.content[0].text);
}

function zotero(handoff, scope, selector) {
  object(handoff, ["capabilities", "snapshot"], "handoff");
  const caps = unpack(handoff.capabilities);
  const data = unpack(handoff.snapshot);
  for (const result of [caps, data]) {
    for (const field of ["contract", "provider", "connection", "library"]) requireMatch(result[field] === scope[field]);
  }
  object(caps, [...Object.keys(scope), "operations", "writes"], "capabilities");
  strings(caps.operations, "operations", true);
  boolean(caps.writes, "writes");
  requireMatch(caps.operations.includes(selector.kind));
  object(data, [...Object.keys(scope), "selector", "observedAt", "libraryVersion", "complete", "records"], "snapshot");
  requireMatch(isDeepStrictEqual(data.selector, selector) && data.complete === true);
  integer(data.libraryVersion, "libraryVersion");
  for (const row of data.records) {
    object(row, ["id", "revision", "title", "doi"], "record");
    integer(row.revision, "revision");
    requireMatch(row.revision <= data.libraryVersion);
  }
  return {
    observedAt: data.observedAt,
    libraryVersion: data.libraryVersion,
    records: data.records,
    tools: ["library_capabilities", "library_snapshot"],
  };
}

function readcube(handoff, scope, selector) {
  const list = selector.kind === "collection";
  object(
    handoff,
    ["connection", "capabilities", ...(list ? ["lists", "search"] : ["observedAt", "papers"])],
    "handoff",
  );
  const status = unpack(handoff.capabilities);
  const tools = ["get_status", ...(list ? ["list_lists", "search_library"] : ["get_paper"])];
  text(status.version, "version");
  requireMatch(
    handoff.connection === scope.connection &&
      status.connected === true &&
      Array.isArray(status.implemented) &&
      tools.every((tool) => status.implemented.includes(tool)),
  );
  let rows, observedAt;
  if (list) {
    const lists = unpack(handoff.lists);
    requireMatch(
      lists.filter((l) => l.id === selector.id).length === 1 &&
        lists.some((l) => l.id === selector.id && l.collection_id === scope.library && l.deleted === false),
    );
    const scan = unpack(handoff.search);
    const filters = {
      listIds: [selector.id],
      tags: [],
      author: null,
      year: null,
      journal: null,
      rating: null,
      readState: null,
      hasFiles: null,
      hasPdf: null,
      hasAnnotations: null,
    };
    requireMatch(
      scan.libraryId === scope.library &&
        isDeepStrictEqual(scan.filters, filters) &&
        scan.complete === true &&
        scan.scanComplete === true &&
        scan.resultsTruncated === false &&
        isDeepStrictEqual(scan.unknownRecordIds, []) &&
        Array.isArray(scan.results) &&
        Number.isSafeInteger(scan.inspectedRecords) &&
        Number.isSafeInteger(scan.sourceTotal) &&
        scan.matchingCount <= scan.inspectedRecords &&
        scan.inspectedRecords <= scan.sourceTotal &&
        scan.matchingCount === scan.results.length,
    );
    rows = scan.results;
    observedAt = scan.observationTime;
  } else {
    rows = handoff.papers.map(unpack);
    observedAt = handoff.observedAt;
  }
  const records = rows.map((row) => {
    requireMatch(
      list
        ? row.libraryId === scope.library && Array.isArray(row.listIds) && row.listIds.includes(selector.id)
        : row.collection_id === scope.library && row.deleted === false,
    );
    const identifiers = list ? row.identifiers : row.ext_ids;
    requireMatch(identifiers !== null && typeof identifiers === "object" && !Array.isArray(identifiers));
    // Neither ReadCube method promises an immutable record revision.
    return {
      id: row.id,
      revision: null,
      title: row.article.title,
      doi: Object.hasOwn(identifiers, "doi") ? identifiers.doi : null,
    };
  });
  return { observedAt, libraryVersion: null, records, tools, serverVersion: status.version };
}

export function capture(request, handoff) {
  const { contract, provider, connection, notBefore } = request.providerScope;
  const scope = { contract, provider, connection, library: request.libraryId };
  const selection = request.selection;
  const selector =
    selection.type === "records"
      ? { kind: "records", ids: selection.recordIds }
      : { kind: "collection", id: selection.id };
  const local = provider === "zotero";
  try {
    const data = local ? zotero(handoff, scope, selector) : readcube(handoff, scope, selector);
    timestamp(data.observedAt, "observedAt");
    requireMatch(Date.parse(data.observedAt) >= Date.parse(notBefore) && Date.parse(data.observedAt) <= Date.now());
    requireMatch(Array.isArray(data.records) && data.records.length <= 50);
    const ids = data.records.map((row) => row.id);
    strings(ids, "recordIds");
    if (selector.kind === "records") requireMatch(isDeepStrictEqual(ids, selector.ids));
    for (const row of data.records) {
      requireMatch((local ? localKey : token).test(row.id));
      text(row.title, "title");
      nullable(row.doi, text, "doi");
    }
    const snapshot = { ...scope, requestId: request.id, selector, complete: true, ...data };
    const snapshotId = "sha256:" + createHash("sha256").update(canonicalJson(snapshot)).digest("hex");
    return { snapshotId, ...snapshot };
  } catch {
    throw new Error("Provider handoff rejected. Check capabilities, scope, observation time and complete membership.");
  }
}

export function checkCoverage(request, handoff, coverage, papers) {
  const snapshot = capture(request, handoff);
  const titles = new Map(snapshot.records.map((row) => [row.id, row.title]));
  requireMatch(papers.every((p) => titles.get(p.recordId) === p.title));
  requireMatch(
    coverage.snapshot === snapshot.snapshotId &&
      coverage.matchedCount === titles.size &&
      coverage.recordIds.every((id) => titles.has(id)),
  );
}
