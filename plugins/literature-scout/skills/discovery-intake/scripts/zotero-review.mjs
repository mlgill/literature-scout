#!/usr/bin/env node
// Offline verification of a trusted host's MCP capture. Never invokes a tool or grants approval.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { doi, titleKey } from "./intake-workflow.mjs";

function requireCheck(ok) {
  if (!ok) throw new Error("Unverified handoff");
}
function exact(obj, keys) {
  requireCheck(
    obj && typeof obj === "object" && !Array.isArray(obj) && isDeepStrictEqual(Object.keys(obj).sort(), keys.sort()),
  );
}
export function unpack(result) {
  requireCheck(
    (!Object.hasOwn(result, "isError") || result.isError === false) &&
      !Object.hasOwn(result, "structuredContent") &&
      Array.isArray(result.content) &&
      result.content.length === 1 &&
      result.content[0].type === "text" &&
      typeof result.content[0].text === "string",
  );
  return JSON.parse(result.content[0].text);
}
function utc(value) {
  requireCheck(typeof value === "string" && new Date(value).toISOString() === value);
  return Date.parse(value);
}
const revision = (v) => Number.isSafeInteger(v) && v >= 0;
const key = (v) => typeof v === "string" && /^[A-Z0-9]{8}$/.test(v);
const nonempty = (v) => typeof v === "string" && Boolean(v.trim());
const line = (v) => nonempty(v) && v === v.trim() && v.length <= 512 && !/[\p{Cc}\p{Cf}]/u.test(v);
const fold = (v) => v.normalize("NFKC").trim().toLowerCase();
function validMetadata(k, v) {
  if (k === "creators")
    return (
      Array.isArray(v) &&
      v.length > 0 &&
      v.length <= 1000 &&
      v.every((c) => {
        const named = Object.hasOwn(c, "name");
        exact(c, named ? ["creatorType", "name"] : ["creatorType", "firstName", "lastName"]);
        return (
          ["author", "contributor", "editor", "translator", "reviewedAuthor"].includes(c.creatorType) &&
          (named ? line(c.name) : line(c.lastName) && (c.firstName === "" || line(c.firstName)))
        );
      })
    );
  if (k === "abstractNote")
    return nonempty(v) && v === v.trim() && v.length <= 65536 && !/[\p{Cc}\p{Cf}]/u.test(v.replaceAll("\n", ""));
  if (k === "url") {
    const url = new URL(v);
    return line(v) && /^https?:\/\//i.test(v) && !url.username && !url.password && !/[\s\\]/u.test(v);
  }
  return (
    ["title", "DOI", "date", "publicationTitle", "volume", "issue", "pages", "repository", "archiveID"].includes(k) &&
    line(v)
  );
}
function compatible(type, fields) {
  requireCheck(["journalArticle", "preprint"].includes(type));
  const forbidden =
    type === "preprint" ? ["publicationTitle", "volume", "issue", "pages"] : ["repository", "archiveID"];
  requireCheck(!forbidden.some((k) => Object.hasOwn(fields, k)));
  if (fields.url) {
    const u = new URL(fields.url);
    if (/^(dx\.)?doi\.org$/.test(u.hostname)) {
      const id = doi(decodeURIComponent(u.pathname.slice(1)));
      requireCheck(id && (!fields.DOI || doi(fields.DOI) === id));
    }
  }
}

// The digest identifies the provider's proposal. Independently check that its
// actual delta stays within the operator's requested action.
function checkUpdate(action, { body, before }) {
  const old = before.fields;
  exact(old, Object.keys(body));
  if (action.kind === "repair_article") {
    // The provider omits fields whose values were already current.
    requireCheck(before.evidence === action.evidence && Object.keys(body).length > 0);
    for (const [field, value] of Object.entries(body)) {
      requireCheck(
        Object.hasOwn(action.fields, field) &&
          isDeepStrictEqual(value, action.fields[field]) &&
          !isDeepStrictEqual(old[field], value),
      );
    }
  } else if (action.kind === "add_tag") {
    exact(action, ["kind", "id", "revision", "tag"]);
    exact(old, ["tags"]);
    requireCheck(
      line(action.tag) &&
        Array.isArray(old.tags) &&
        old.tags.length < 200 &&
        old.tags.every((t) => {
          exact(t, Object.hasOwn(t, "type") ? ["tag", "type"] : ["tag"]);
          return (
            (t.type === undefined || t.type === 0 || t.type === 1) && line(t.tag) && fold(t.tag) !== fold(action.tag)
          );
        }),
    );
    requireCheck(isDeepStrictEqual(body, { tags: [...old.tags, { tag: action.tag }] }));
  } else {
    exact(action, ["kind", "id", "revision", "collection", "operation"]);
    exact(old, ["collections"]);
    const ids = old.collections,
      destination = before.collection,
      adding = action.operation === "add";
    requireCheck(
      action.kind === "membership" &&
        (adding || action.operation === "remove") &&
        key(action.collection) &&
        destination.id === action.collection &&
        revision(destination.revision) &&
        nonempty(destination.name) &&
        (destination.parent === false || key(destination.parent)) &&
        Array.isArray(ids) &&
        ids.length <= (adding ? 199 : 200) &&
        ids.every(key) &&
        new Set(ids).size === ids.length &&
        adding !== ids.includes(action.collection),
    );
    const collections = adding ? [...ids, action.collection] : ids.filter((id) => id !== action.collection);
    requireCheck(isDeepStrictEqual(body, { collections }));
  }
}

// The provider commits to this sorted JSON at preview. A digest detects changed
// handoffs. Only the trusted session and the provider journal establish authority.
function fingerprint(value) {
  const canonical = JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  return createHash("sha256").update(canonical).digest("hex");
}
// Only the trusted host supplies the operator's journal, never the MCP capture.
// Match gate.mjs v1. A changed journal format requires a new verification path.
function checkJournal(directory, scope, action, plan, receipt) {
  requireCheck(isAbsolute(directory) && realpathSync(directory) === directory);
  const owned = (stat) => stat.uid === process.getuid() && (stat.mode & 0o077) === 0;
  const root = lstatSync(directory);
  requireCheck(root.isDirectory() && owned(root));
  const identity = [scope.provider, scope.connection, scope.library];
  const pending = join(directory, fingerprint(identity) + ".pending");
  const idle = () => requireCheck(lstatSync(pending, { throwIfNoEntry: false }) === undefined);
  idle();
  const { method, path, body, version } = plan;
  const name = fingerprint({ identity, path, version: method === "POST" ? null : version, body });
  const fd = openSync(
    join(directory, name + ".verified"),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    requireCheck(stat.isFile() && owned(stat) && stat.nlink === 1 && stat.size <= 4096);
    const lines = readFileSync(fd, "utf8").split("\n");
    requireCheck([3, 4].includes(lines.length) && lines.at(-1) === "");
    const intent = {
      digest: receipt.digest,
      bodyFingerprint: fingerprint(body),
      kind: action.kind,
      method,
      path,
      version,
      ...(action.kind === "add_note" ? { parent: action.id, parentRevision: action.revision } : {}),
    };
    const recorded = JSON.parse(lines[0]);
    if (lines.length === 4) {
      requireCheck(isDeepStrictEqual(JSON.parse(lines[1]), { written: receipt.key }));
      if (recorded.localReview === true) Object.assign(intent, { localReview: true, permissions: 1 });
      else Object.assign(intent, { dialogCodeMatched: true });
    } else if (recorded.dialogCodeMatched === true) Object.assign(intent, { dialogCodeMatched: true });
    requireCheck(isDeepStrictEqual(recorded, intent) && isDeepStrictEqual(JSON.parse(lines.at(-2)), receipt));
  } finally {
    closeSync(fd);
  }
  idle();
}

export function validateMetadata(action) {
  const importing = action.kind === "import_article";
  if (importing || action.kind === "repair_article") {
    exact(action, [
      "kind",
      "evidence",
      "fields",
      ...(importing ? (Object.hasOwn(action, "itemType") ? ["itemType"] : []) : ["id", "revision"]),
    ]);
    requireCheck(
      line(action.evidence) &&
        action.fields &&
        Object.getPrototypeOf(action.fields) === Object.prototype &&
        Object.keys(action.fields).length > 0 &&
        Object.entries(action.fields).every(([k, v]) => validMetadata(k, v)),
    );
    if (importing || Object.hasOwn(action.fields, "title")) requireCheck(titleKey(action.fields.title));
    if (Object.hasOwn(action.fields, "DOI"))
      requireCheck(/^10\.\d{4,9}\/\S+$/u.test(action.fields.DOI) && doi(action.fields.DOI));
  }
  const type = Object.hasOwn(action, "itemType") ? action.itemType : "journalArticle";
  if (importing) compatible(type, action.fields);
  return type;
}

export function review(mode, request, capture, directory) {
  requireCheck(["inventory", "preview", "receipt"].includes(mode));
  exact(request, ["scope", "startedAt", "expiresAt", "action", "unresolved"]);
  const { scope, action, expiresAt } = request;
  exact(scope, ["contract", "provider", "connection", "library"]);
  requireCheck(
    scope.contract === 1 &&
      scope.provider === "zotero" &&
      scope.library === "users/0" &&
      typeof scope.connection === "string" &&
      /^[A-Za-z0-9_-]{1,128}$/.test(scope.connection),
  );
  const start = utc(request.startedAt),
    end = utc(expiresAt),
    now = Date.now();
  requireCheck(start <= now && end > start && end - start <= 600000 && (mode === "receipt" || end > now));
  requireCheck(Array.isArray(request.unresolved) && request.unresolved.length === 0);
  const importing = action.kind === "import_article";
  requireCheck(
    importing || ["repair_article", "add_tag", "add_note", "create_collection", "membership"].includes(action.kind),
  );
  const type = validateMetadata(action);
  const tools = ["library_capabilities", "library_preview", "library_apply"];
  if (importing) tools.push("library_inventory");
  exact(capture, [
    "tools",
    "capabilities",
    ...(importing ? ["inventory"] : []),
    ...(mode !== "inventory" ? ["preview"] : []),
    ...(mode === "receipt" ? ["receipt"] : []),
  ]);
  requireCheck(Array.isArray(capture.tools) && tools.every((name) => capture.tools.includes(name)));
  const caps = unpack(capture.capabilities);
  const scoped = (reply) => Object.entries(scope).every(([k, v]) => reply[k] === v);
  requireCheck(scoped(caps) && caps.writes === true);

  let scan;
  if (importing) {
    scan = unpack(capture.inventory);
    const observed = utc(scan.observedAt);
    requireCheck(
      scoped(scan) &&
        isDeepStrictEqual(action.fields, scan.fields) &&
        observed >= start &&
        observed <= now &&
        observed <= end &&
        scan.complete === true &&
        revision(scan.libraryVersion) &&
        revision(scan.count) &&
        typeof scan.fingerprint === "string" &&
        /^[a-f0-9]{64}$/.test(scan.fingerprint) &&
        Array.isArray(scan.matches) &&
        scan.matches.length === 0,
    );
    if (mode === "inventory") return "no_title_or_doi_match";
  } else requireCheck(mode !== "inventory");

  const { digest, reviewId, plan, expiresAt: expiry } = unpack(capture.preview);
  requireCheck(
    nonempty(reviewId) && expiresAt === expiry && digest === fingerprint({ scope, action, expiresAt, plan, reviewId }),
  );
  if (plan.method === "POST")
    requireCheck(
      plan.target === plan.path &&
        revision(plan.version) &&
        plan.before.version === plan.version &&
        plan.before.complete === true,
    );
  if (importing) {
    const before = plan.before;
    requireCheck(
      plan.method === "POST" &&
        plan.path === "users/0/items" &&
        isDeepStrictEqual(plan.body, [{ ...action.fields, itemType: type }]) &&
        before.evidence === action.evidence &&
        before.fingerprint === scan.fingerprint &&
        before.count === scan.count &&
        before.version === scan.libraryVersion &&
        plan.version === scan.libraryVersion,
    );
  } else if (action.kind === "create_collection") {
    exact(action, ["kind", "name"]);
    requireCheck(
      line(action.name) &&
        plan.method === "POST" &&
        plan.path === "users/0/collections" &&
        isDeepStrictEqual(plan.body, [{ name: action.name, parentCollection: false }]),
    );
  } else {
    requireCheck(key(action.id) && revision(action.revision));
    if (action.kind === "add_note") {
      exact(action, ["kind", "id", "revision", "text"]);
      requireCheck(
        nonempty(action.text) &&
          action.text.length <= 4000 &&
          !/[\p{Cc}\p{Cf}]/u.test(action.text.replaceAll("\n", "")),
      );
      const note =
        "<p>" +
        action.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\n", "<br>") +
        "</p>";
      requireCheck(
        plan.method === "POST" &&
          plan.path === "users/0/items" &&
          plan.version >= action.revision &&
          isDeepStrictEqual(plan.body, [{ itemType: "note", parentItem: action.id, note }]) &&
          plan.before.parent === action.id &&
          plan.before.revision === action.revision,
      );
    } else {
      requireCheck(
        plan.method === "PATCH" &&
          plan.target === action.id &&
          plan.path === "users/0/items/" + action.id &&
          plan.version === action.revision,
      );
      if (action.kind === "repair_article") compatible(plan.before.itemType ?? "journalArticle", action.fields);
      checkUpdate(action, plan);
    }
  }
  if (mode === "preview") return "review_only";
  const receipt = unpack(capture.receipt);
  exact(receipt, ["status", "digest", "key"]);
  requireCheck(
    receipt.status === "verified" &&
      receipt.digest === digest &&
      key(receipt.key) &&
      (plan.method !== "PATCH" || receipt.key === action.id),
  );
  checkJournal(directory, scope, action, plan, receipt);
  return "verified_provider_receipt";
}

if (import.meta.main)
  try {
    const [mode, request, capture, directory, ...extra] = process.argv.slice(2);
    requireCheck(extra.length === 0 && (mode === "receipt") === (directory !== undefined));
    const read = (path) => JSON.parse(readFileSync(path, "utf8"));
    console.log(JSON.stringify({ status: review(mode, read(request), read(capture), directory) }));
  } catch {
    console.error(
      "Zotero handoff unverified. Stop and reconcile any possible dispatch with the operator. Never retry automatically.",
    );
    process.exitCode = 1;
  }
