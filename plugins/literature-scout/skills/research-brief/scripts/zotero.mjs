// Direct local evidence. The installed launcher pins the profile and validates the
// running server. No model-supplied executable, file path, key or URL is opened.
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { parseArgs, isDeepStrictEqual } from "node:util";
import { capture, unpack } from "./provider.mjs";
import { validateRequest } from "./request.mjs";
import { OPERATIONS } from "./evidence.mjs";
import { writeBrief } from "./render.mjs";

export const usage =
  "node brief.mjs zotero (--record KEY … | --collection KEY | --filter FIELD=VALUE … --match all|any) [--attachment KEY] (--pages 1,2|all [--find TEXT] | --find TEXT) --out NEW_DIRECTORY";
const check = (ok) => {
  if (!ok) throw Error("Incomplete or changed local evidence");
};
const key = /^[A-Z0-9]{8}$/;
const clean = (s) => s.replace(/[\p{Cc}\s]+/gu, " ").trim();

function noteText(html) {
  const names = { quot: '"', amp: "&", apos: "'", lt: "<", gt: ">", nbsp: " " };
  return clean(
    html
      .replace(/<\/?(?:p|li|br|div|blockquote|h[1-6]|td|th|tr|pre|hr)\b[^>]*>/gi, " ")
      .replace(/<[^>]+>/g, "")
      .replace(/&(quot|amp|apos|lt|gt|nbsp|#\d+|#x[\da-fA-F]+);/g, (entity, code) => {
        if (Object.hasOwn(names, code)) return names[code];
        const value = Number(code.slice(1).replace(/^x/, "0x"));
        return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
          ? String.fromCodePoint(value)
          : entity;
      }),
  );
}

// Any new absolute path outside a Git worktree. The renderer creates the directory
// owner-only. Checked before the first tool call and again just before rendering.
function privateDestination(out) {
  check(resolve(out) === out && !lstatSync(out, { throwIfNoEntry: false }));
  for (let dir = realpathSync(dirname(out)); dir !== dirname(dir); dir = dirname(dir)) {
    check(!lstatSync(join(dir, ".git"), { throwIfNoEntry: false }));
  }
}

// Resolve an explicit filter into the same exact-record selection used by both
// providers. A partial index can identify positive matches but cannot prove absence.
async function resolveSearch(call, scope, filters, match, stage) {
  stage?.("filter-search-unavailable-or-incompatible");
  const query = { ...scope, filters, match, start: 0, limit: 50 };
  const read = async () => unpack(await call("library_search", query));
  const result = await read();
  const { coverage, complete, rows, total, next, libraryVersion, indexDigest } = result;
  const count = (n) => Number.isSafeInteger(n) && n >= 0;
  const text = filters.some((f) => f.field === "text");
  check(result.provider === "zotero" && Object.entries(scope).every(([k, v]) => result[k] === v));
  check(count(libraryVersion) && count(total) && Array.isArray(rows));
  check(["complete", "partial", "unavailable"].includes(coverage.status));
  check(
    ["papers", "unsupported", "pdfs", "withoutPdf", "indexed", "partial", "unavailable"].every((k) =>
      count(coverage[k]),
    ),
  );
  check(coverage.papers >= total && coverage.indexed + coverage.partial + coverage.unavailable === coverage.pdfs);
  if (complete)
    check(!coverage.unsupported && (!text || (!coverage.withoutPdf && !coverage.partial && !coverage.unavailable)));
  const labels = filters.map((f) => (f.exclude ? "!" : "") + f.field);
  for (const row of rows) {
    check(Array.isArray(row.matched) && row.matched.length > 0 && row.matched.length <= labels.length);
    let from = 0;
    for (const field of row.matched) {
      const pos = labels.indexOf(field, from);
      check(pos >= from);
      from = pos + 1;
    }
    if (match === "all") check(row.matched.length === labels.length);
  }
  if (text) check(/^[a-f0-9]{64}$/.test(indexDigest));
  stage?.("narrow-filters-to-at-most-50-papers");
  check(next === null && total === rows.length && total <= query.limit);
  check(complete === (coverage.status === "complete"));
  const records = rows.map(({ id, revision, title, doi }) => ({ id, revision, title, doi }));
  const ids = records.map((r) => r.id);
  check(ids.every((id) => key.test(id)) && new Set(ids).size === ids.length);
  const summary = [
    "library_search " + match + " " + JSON.stringify(filters),
    "library revision " + libraryVersion,
    coverage.status + " coverage of " + coverage.papers + " papers, " + coverage.unsupported + " unsupported",
    ...(text
      ? [
          `PDFs ${coverage.pdfs}, indexed ${coverage.indexed}, partial ${coverage.partial}, unavailable ${coverage.unavailable}, papers without PDFs ${coverage.withoutPdf}, index ${indexDigest}`,
        ]
      : []),
    ...(!complete ? ["Known matches only. Other records may match."] : []),
  ].join(" · ");
  return {
    records,
    ids,
    libraryVersion,
    summary,
    status: coverage.status,
    matches: new Map(rows.map((row) => [row.id, row.matched])),
    async recheck() {
      stage?.("filter-results-or-index-changed");
      check(isDeepStrictEqual(await read(), result));
    },
  };
}

export async function localBrief(args, call, stage, validateDestination) {
  stage?.("invalid-arguments");
  const { values: o, tokens } = parseArgs({
    tokens: true,
    args,
    options: Object.fromEntries(
      ["record", "attachment", "collection", "filter", "match", "pages", "find", "out"].map((x) => [
        x,
        { type: "string", multiple: x === "record" || x === "filter" },
      ]),
    ),
  });
  const seen = new Set();
  for (const t of tokens) {
    check(t.kind === "option" && (!seen.has(t.name) || Array.isArray(o[t.name])));
    seen.add(t.name);
  }
  check(o.out && [o.record, o.collection, o.filter].filter((x) => x !== undefined).length === 1);
  if (o.record)
    check(o.record.length <= 50 && o.record.every((id) => key.test(id)) && new Set(o.record).size === o.record.length);
  if (o.collection !== undefined) check(key.test(o.collection));
  if (o.attachment !== undefined) check(o.record?.length === 1 && key.test(o.attachment));
  check(o.filter ? o.filter.length <= 32 && ["all", "any"].includes(o.match) : o.match === undefined);
  const filters = o.filter?.map((raw) => {
    const m = /^(!?)(title|creator|year|doi|tag|collection|abstract|note|text)=(.+)$/u.exec(raw);
    check(m && m[3].trim() && m[3].length <= 512 && !/\p{Cc}/u.test(m[3]));
    return { field: m[2], value: m[3], ...(m[1] ? { exclude: true } : {}) };
  });
  if (o.find !== undefined) check(clean(o.find));
  const find = o.find === undefined ? null : new RegExp(clean(o.find).replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"), "iu");
  const allPages = o.pages === "all" || (o.pages === undefined && find !== null);
  check(allPages || /^[1-9]\d*(,[1-9]\d*)*$/.test(o.pages));
  const pages = allPages
    ? []
    : o.pages
        .split(",")
        .map(Number)
        .sort((a, b) => a - b);
  check(pages.every(Number.isSafeInteger) && new Set(pages).size === pages.length);
  stage?.("use-new-absolute-output-directory-outside-git");
  validateDestination?.(o.out);
  stage?.("profile-or-local-reader-unavailable");
  const notBefore = new Date().toISOString();
  const capabilities = await call("library_capabilities", {});
  const caps = unpack(capabilities);
  check(
    caps.provider === "zotero" &&
      caps.contract === 1 &&
      caps.library === "users/0" &&
      typeof caps.writes === "boolean" &&
      (!o.filter || caps.operations.includes("search")) &&
      caps.operations.includes(o.collection ? "collection" : "records"),
  );
  const { contract, library, connection } = caps;
  const scope = { contract, connection, library };
  const search = filters ? await resolveSearch(call, scope, filters, o.match, stage) : null;
  if (search && !search.ids.length) {
    await search.recheck();
    return {
      status: search.status === "complete" ? "empty" : search.status,
      searchCoverage: search.status,
      papers: 0,
      pdfs: 0,
      claims: 0,
      output: false,
    };
  }
  const selector = o.collection
    ? { kind: "collection", id: o.collection }
    : { kind: "records", ids: search ? search.ids : o.record };
  const req = validateRequest({
    schemaVersion: 1,
    id: "local-sources",
    libraryId: library,
    providerScope: { contract, provider: "zotero", connection, notBefore },
    question:
      o.find === undefined
        ? "What is on the selected pages?"
        : "Where does “" + clean(o.find) + "” appear in the selected pages and reader notes?",
    scope: {
      include: [
        ...(search ? [search.summary] : []),
        allPages ? "All physical pages" : "Physical pages " + pages.join(", "),
        o.attachment ? "Attachment " + o.attachment : "All stored PDF attachments",
        "Article notes and page annotations",
      ],
      exclude: ["Scientific interpretation"],
      dateFrom: null,
      dateTo: null,
    },
    sourceMode: "existing",
    selection:
      selector.kind === "records" ? { type: "records", recordIds: selector.ids } : { type: "list", id: selector.id },
    tagsToAdd: [],
    destinationList: null,
    readingList: { action: "preserve", tag: null },
    purchasing: {
      mode: "forbid",
      authorization: null,
      currency: null,
      maxPerArticle: null,
      maxTotal: null,
      maxArticles: null,
    },
    importNew: false,
    attachPdf: false,
    maxPapers: null,
  });
  const get = async (name, args) => {
    const value = unpack(await call(name, args));
    check(value.provider === "zotero" && Object.entries(args).every(([k, v]) => value[k] === v));
    return value;
  };
  const snapshot = () => call("library_snapshot", { ...scope, selector });
  stage?.("selection-or-membership");
  const handoff = { capabilities, snapshot: await snapshot() };
  const before = capture(req, handoff);
  if (search)
    check(search.libraryVersion === before.libraryVersion && isDeepStrictEqual(search.records, before.records));
  const papers = [],
    claims = [],
    receipts = [],
    originals = [];
  const boundary =
    "Excerpts from extracted page text only. Reader notes and annotations are separate, unverified context.";
  // This route provides bounded excerpts, even when every page was queried.
  const partial = before.records.length > 0;
  let scannedPages = 0,
    matchingNotes = 0;
  for (const record of before.records) {
    const ordinal = "paper " + (papers.length + 1);
    stage?.("paper-or-attachment, " + ordinal);
    const parent = { ...scope, parent: record.id, parentRevision: record.revision };
    const source = await get("library_paper", parent);
    check(
      source.complete === true &&
        source.metadata.title === record.title &&
        new Set(source.files.map((f) => f.id)).size === source.files.length,
    );
    const files = source.files.filter(
      (f) => f.pdf === true && f.stored === true && (o.attachment === undefined || o.attachment === f.id),
    );
    if (o.attachment) check(files.length === 1);
    const locations = [],
      observations = [],
      limits = new Set([boundary]),
      identities = [];
    const id = "paper-" + record.id;
    const add = (text, label, physicalPage) => {
      const ref = "source-" + (locations.length + 1);
      locations.push({ id: ref, label, physicalPage, url: null });
      observations.push({ id: ref, text, locationIds: [ref] });
      return ref;
    };
    let hasText = false;
    if (!files.length) limits.add("No stored PDF selected or available.");
    if (o.attachment === undefined && source.files.some((f) => f.pdf && !f.stored)) {
      limits.add("Linked PDFs are outside local storage.");
    }
    for (const [index, file] of files.entries()) {
      const context = ordinal + ", PDF " + (index + 1);
      check(key.test(file.id) && Number.isSafeInteger(file.revision) && file.revision >= 0);
      const input = { ...parent, attachment: file.id, attachmentRevision: file.revision, use: "local-evidence" };
      stage?.("check-PDF-and-marks, " + context + ", first requested page " + (allPages ? 1 : pages[0]));
      const native = [];
      let first;
      if (pages[0] > 1) {
        // A short supplement must not prevent reading a longer article.
        first = await get("library_marks", input);
        check(
          first.complete &&
            Number.isSafeInteger(first.pageCount) &&
            first.pageCount > 0 &&
            /^[a-f0-9]{64}$/.test(first.sha256) &&
            /^[a-f0-9]{64}$/.test(first.handle),
        );
      }
      const label = clean(file.title || file.filename || "PDF") + " [" + file.id + " v" + file.revision + "]";
      let missed = 0;
      let pageTotal = allPages ? 1 : pages.length;
      for (let i = 0; i < pageTotal; i++) {
        const page = allPages ? i + 1 : pages[i];
        if (first && page > first.pageCount) {
          limits.add(label + " has no page " + page + ".");
          continue;
        }
        stage?.("check-PDF-or-select-another-attachment, " + context + ", page " + page);
        const row = await get("library_pages", { ...input, page, ...(first ? { handle: first.handle } : {}) });
        check(
          row.complete === true &&
            Number.isSafeInteger(row.pageCount) &&
            row.pageCount >= page &&
            /^[a-f0-9]{64}$/.test(row.sha256) &&
            /^[a-f0-9]{64}$/.test(row.handle),
        );
        first ??= row;
        if (allPages) pageTotal = first.pageCount;
        check(first.sha256 === row.sha256 && first.pageCount === row.pageCount);
        const place = label + " · page " + page + " of " + row.pageCount;
        if (row.otherTypes.length) {
          limits.add(place + " · unsupported embedded types " + row.otherTypes.join(", "));
        }
        const text = clean(row.text);
        scannedPages++;
        const at = find ? text.search(find) : 0;
        if (!text) {
          limits.add(place + " has no extractable text.");
        } else if (at < 0) {
          missed++;
        } else {
          hasText = true;
          const quote = text.slice(Math.max(0, at - 120), at + Math.max(360, o.find?.length ?? 0));
          const ref = add(quote, place, page);
          claims.push({
            id: "hit-" + (claims.length + 1),
            text: place + " contains “" + quote + "”.",
            boundary,
            citations: [{ paperId: id, observationIds: [ref] }],
          });
        }
        native.push({ page, rows: row.native });
        for (const a of row.native) {
          check(
            (a.page === page || a.endPage === page) &&
              key.test(a.id) &&
              Number.isSafeInteger(a.revision) &&
              a.revision >= 0,
          );
          const mark =
            place +
            " · native annotation " +
            a.id +
            " v" +
            a.revision +
            " · " +
            clean(a.type) +
            (a.endPage > a.page ? " spanning pages " + a.page + "–" + a.endPage : "");
          const quote = a.text == null ? "" : clean(a.text);
          const comment = a.comment == null ? "" : clean(a.comment);
          if (quote) add(quote, mark + " · selected quotation", page);
          if (comment) add(comment, mark + " · reader comment", page);
          if (!quote && !comment) add("No text or comment recorded.", mark, page);
        }
        for (const [i, a] of row.embedded.entries()) {
          check(a.page === page && Array.isArray(a.quads) && a.quads.length > 0 && a.quads.length % 8 === 0);
          add(
            "Embedded highlight · regions " +
              a.quads.length / 8 +
              " · " +
              (a.comment == null ? "" : "Reader comment — " + clean(a.comment)),
            place + " · embedded mark " + (i + 1),
            page,
          );
        }
      }
      if (missed) limits.add(label + " · " + missed + " pages had no literal match in the extracted text.");
      receipts.push({ ...input, handle: first.handle, sha256: first.sha256, native, context });
      identities.push(label + " SHA-256 " + first.sha256);
    }
    stage?.("check-article-notes, " + ordinal);
    for (const note of source.notes) {
      check(key.test(note.id) && Number.isSafeInteger(note.revision));
      const value = noteText(note.html);
      const hit = find && find.test(value);
      if (hit) matchingNotes++;
      if (value)
        add(value, "Article note " + note.id + " v" + note.revision + (hit ? " · matching reader note" : ""), null);
    }
    if (!hasText) {
      // Metadata-only papers cannot support research observations. Keep notes and marks
      // in their own labeled locations with the original physical page, if applicable.
      for (const [i, item] of observations.entries()) locations[i].label += " — " + item.text;
      observations.length = 0;
    }
    originals.push({ source, parent, ordinal });
    const detail = [
      hasText
        ? "Partial excerpts from the original PDF, without a full-paper review."
        : "No PDF excerpt cited. Reader context is listed separately.",
      ...(search ? ["Matched filters " + search.matches.get(record.id).join(", ")] : []),
      "Record " + record.id + " v" + record.revision,
      ...(record.doi ? ["DOI " + record.doi] : []),
      ...identities,
      ...(source.tags.length ? ["Tags • " + source.tags.map((tag) => clean(tag)).join(", ")] : []),
    ].join(" · ");
    papers.push({
      id,
      recordId: record.id,
      origin: "existing",
      libraryStatus: "existing",
      title: record.title,
      authors: (source.metadata.creators ?? [])
        .filter((c) => c.creatorType === "author")
        .map((c) => clean(c.name ?? [c.firstName, c.lastName].join(" ")))
        .filter(Boolean),
      publicationDate: null,
      publicationStatus: null,
      version: "Zotero revision " + record.revision,
      versionDate: null,
      sourceUrl: null,
      pdfUrl: null,
      sourceCoverage: {
        level: hasText ? "full-text" : "metadata-only",
        detail,
        sourceFingerprint:
          files.length === 1
            ? { kind: "sha256", value: receipts.at(-1).sha256 }
            : { kind: "snapshot", value: before.snapshotId },
        inspectedAt: before.observedAt,
      },
      locations,
      observations,
      interpretation: null,
      limitations: [...limits],
      outcomes: Object.fromEntries(
        OPERATIONS.map((k) => [k, { status: "not-requested", detail: null, verification: null, cost: null }]),
      ),
    });
  }
  for (const { sha256, native, context, ...input } of receipts) {
    stage?.("recheck-source-or-annotations, " + context);
    const marks = await get("library_marks", input);
    check(
      marks.complete === true &&
        marks.sha256 === sha256 &&
        native.every(({ page, rows }) =>
          isDeepStrictEqual(
            rows,
            marks.native.filter((a) => a.page === page || a.endPage === page),
          ),
        ),
    );
    check((await get("library_pdf", input)).sha256 === sha256);
  }
  for (const { source, parent, ordinal } of originals) {
    stage?.("changed-paper, " + ordinal);
    check(isDeepStrictEqual(source, await get("library_paper", parent)));
  }
  stage?.("selection-changed");
  const after = capture(req, { capabilities, snapshot: await snapshot() });
  check(before.libraryVersion === after.libraryVersion && isDeepStrictEqual(before.records, after.records));
  if (search) await search.recheck();
  const recordIds = before.records.map((r) => r.id);
  const evidence = {
    schemaVersion: 1,
    requestId: req.id,
    title: "Zotero evidence brief",
    preparedAt: new Date().toISOString(),
    summary: null,
    papers,
    claims,
    examples: [],
    synthesis: [],
    coverage: {
      library: {
        status: partial ? "partial" : "complete",
        matchedCount: papers.length,
        screenedCount: papers.length,
        detail: partial
          ? "Selected records verified. Inspected " +
            scannedPages +
            " pages for available text and checked article notes."
          : null,
        recordIds,
        snapshot: before.snapshotId,
      },
      discovery: { status: "not-requested", matchedCount: null, screenedCount: 0, detail: null, queries: [] },
      limitations: [boundary, ...(search && search.status !== "complete" ? [search.summary] : [])],
    },
  };
  stage?.("use-new-absolute-output-directory-outside-git");
  validateDestination?.(o.out);
  stage?.("output-directory-or-render");
  const { status } = await writeBrief(req, evidence, o.out, handoff);
  return {
    status,
    papers: papers.length,
    pdfs: receipts.length,
    claims: claims.length,
    scannedPages,
    matchingNotes,
    ...(search ? { searchCoverage: search.status } : {}),
  };
}

// One outstanding JSON-RPC request at a time to the fixed local reader.
// No request deadlines. A broken stream or an unexpected reply aborts the run.
export async function runLocal(args, stage) {
  return withLocalSession(false, stage, (call) => localBrief(args, call, stage, privateDestination));
}

export async function withLocalSession(intake, stage, run) {
  process.umask(0o077);
  let child, request;
  async function call(name, input) {
    // First call occurs only after CLI and output checks.
    if (!child) {
      stage("reader-launch");
      const reader = join(homedir(), ".local/share/zotero-mcp/reader.cjs");
      // The reader's usual runtime when installed there, otherwise the Node running Scout.
      const usual = "/usr/local/bin/node";
      const node = existsSync(usual) ? usual : process.execPath;
      child = spawn("/usr/bin/env", ["-i", node, reader], {
        env: {},
        stdio: ["pipe", "pipe", "ignore"],
      });
      const lines = createInterface({ input: child.stdout });
      const close = () => lines.close();
      child.on("error", close);
      child.stdin.on("error", close);
      lines.on("error", close);
      const replies = lines[Symbol.asyncIterator]();
      const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
      let id = 0;
      request = async (method, params) => {
        check(!child.stdin.destroyed);
        send({ id: ++id, method, params });
        let reply;
        // A write-capable server may advertise attended tools after initialization.
        do {
          reply = JSON.parse((await replies.next()).value);
        } while (
          (id === 2 || method === "tools/list") &&
          reply.jsonrpc === "2.0" &&
          reply.method === "notifications/tools/list_changed" &&
          !("id" in reply || "error" in reply || "result" in reply)
        );
        check(!("method" in reply));
        check(reply.jsonrpc === "2.0" && reply.id === id && !Object.hasOwn(reply, "error") && reply.result);
        return reply.result;
      };
      const protocolVersion = "2025-11-25";
      const init = await request("initialize", {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: intake === true ? "literature-scout-intake" : "literature-scout", version: "1" },
      });
      check(
        init.protocolVersion === protocolVersion && init.serverInfo.name === "zotero-mcp" && init.capabilities.tools,
      );
      send({ method: "notifications/initialized" });
      stage("profile-or-local-reader-unavailable");
    }
    return request("tools/call", { name, arguments: input });
  }
  try {
    return await run(call, async () => {
      const list = await request("tools/list", {});
      check(!list.nextCursor);
      return list.tools.map((t) => t.name);
    });
  } finally {
    child?.stdin.end();
  }
}
