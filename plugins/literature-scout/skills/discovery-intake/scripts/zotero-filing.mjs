// One vetted work. Only the explicitly attended file command can dispatch.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { readDiscoverySettings } from "./discovery-window.mjs";
import { resolveCandidate } from "./candidate.mjs";
import { review, unpack, validateMetadata } from "./zotero-review.mjs";
import { loadTopicVocabulary, reviewTopicVocabulary } from "./topic-vocabulary.mjs";
import { doi } from "./intake-workflow.mjs";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const text = (s) => typeof s === "string" && s.trim().length > 0;
const exact = (x, names) => assert.deepEqual(Object.keys(x).sort(), names.split(" ").sort());
const read = (p) => JSON.parse(readFileSync(p, "utf8"));

function selected(report, decision, vocabulary, intakeTag) {
  exact(decision, "provider identifier identityReview unresolved topics abstain collection repair");
  assert(decision.provider === "zotero" && text(decision.identityReview));
  assert.deepEqual(decision.unresolved, []);
  assert(text(report.observedAt) && Date.parse(report.observedAt) <= Date.now());
  let action, source;
  if (report.kind === "vetted") {
    exact(report, "kind observedAt citation version itemType fields");
    const { citation, version, itemType, fields } = report;
    assert(text(citation) && text(version) && text(decision.identifier));
    action = { kind: "import_article", itemType, fields, evidence: citation + " / " + version };
    source = { citation, version };
    assert(
      (text(fields.DOI) && doi(fields.DOI) && doi(fields.DOI) === doi(decision.identifier)) ||
        (!fields.DOI && text(fields.url) && fields.url === decision.identifier),
    );
  } else {
    const result = resolveCandidate(report, decision.identifier);
    action = result.action;
    source = result.candidate;
  }
  validateMetadata(action);
  const { topics, abstain, collection, repair } = decision;
  const fields = { ...action.fields };
  if (repair !== null) {
    exact(repair, "fields evidence");
    assert(Object.keys(repair.fields).length > 0);
    // Only supplement this exact version. Identity changes require separate reconciliation.
    for (const name of Object.keys(repair.fields)) {
      assert(
        !["title", "date", "DOI", "url", "archiveID", "repository"].includes(name) && !Object.hasOwn(fields, name),
      );
    }
    Object.assign(fields, repair.fields);
    validateMetadata({ ...action, fields, evidence: repair.evidence });
  }
  assert(
    text(intakeTag) &&
      intakeTag === intakeTag.trim().normalize("NFC") &&
      intakeTag.length <= 512 &&
      !/[\p{Cc}\p{Cf}]/u.test(intakeTag),
  );
  const fold = (s) => s.normalize("NFKC").trim().toLowerCase();
  assert(!vocabulary.topics.some((x) => x.kind === "topic" && fold(x.name) === fold(intakeTag)));
  assert(!vocabulary.retired.some((x) => fold(x.name) === fold(intakeTag)));
  assert(Array.isArray(topics) && (topics.length ? abstain === null : text(abstain)));
  const tags = [intakeTag];
  for (const t of topics) {
    exact(t, "name quote reason exclusionReview");
    assert(
      vocabulary.topics.some((x) => x.kind === "topic" && x.name === t.name) &&
        text(t.reason) &&
        text(t.exclusionReview),
    );
    assert(text(t.quote) && [fields.title, fields.abstractNote].some((v) => text(v) && v.includes(t.quote)));
    assert(!tags.some((name) => fold(name) === fold(t.name)));
    tags.push(t.name);
  }
  if (collection !== null) {
    exact(collection, "id name parent");
    assert(text(collection.name) && /^[A-Z0-9]{8}$/.test(collection.id));
    assert(collection.parent === false || /^[A-Z0-9]{8}$/.test(collection.parent));
  }
  return {
    reportHash: hash(report),
    observedAt: report.observedAt,
    source,
    action,
    decision,
    tags,
    vocabularyHash: hash(vocabulary),
    revision: vocabulary.revision,
  };
}

export async function filing({
  mode,
  call,
  tools,
  journal,
  directory,
  report,
  decision,
  vocabulary,
  intakeTag,
  stage,
}) {
  assert(["choices", "plan", "file"].includes(mode));
  assert(realpathSync(directory) === directory);
  const owner = lstatSync(directory);
  assert(owner.isDirectory() && owner.uid === process.getuid() && !(owner.mode & 0o077));
  const save = (file, data) =>
    writeFileSync(join(directory, file + ".json"), JSON.stringify(data, null, 2), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
  stage?.("candidate or classification validation");
  const work = mode === "choices" ? null : selected(report, decision, vocabulary, intakeTag);
  stage?.("registered launcher");
  const capabilities = await call("library_capabilities", {});
  stage?.("provider capabilities");
  if (typeof tools === "function") tools = await tools();
  const caps = unpack(capabilities);
  const { connection, contract, library, provider } = caps;
  assert(
    provider === "zotero" &&
      text(connection) &&
      contract === 1 &&
      library === "users/0" &&
      typeof caps.writes === "boolean" &&
      (mode === "choices" || caps.writes === true),
  );
  const scope = { provider, connection, contract, library };
  const args = { connection, contract, library };
  async function get(name, input) {
    const result = unpack(await call(name, { ...args, ...input }));
    for (const k in scope) assert.equal(result[k], scope[k]);
    return result;
  }
  async function list(kind) {
    const rows = [],
      keys = new Set();
    let cursor = {},
      total,
      version;
    while (true) {
      const page = await get(kind === "tags" ? "library_catalog" : "library_browse", {
        kind,
        start: rows.length,
        limit: 100,
        ...cursor,
      });
      if (!rows.length) {
        version = page.libraryVersion;
        total = page.total;
      }
      assert(
        Number.isSafeInteger(version) &&
          version >= 0 &&
          Number.isSafeInteger(total) &&
          page.total === total &&
          page.libraryVersion === version,
      );
      for (const row of page.rows) {
        const key = kind === "tags" ? row.tag : row.id;
        assert(text(key) && !keys.has(key));
        keys.add(key);
        rows.push(row);
      }
      if (page.next === null) {
        assert(page.complete === true && rows.length === total);
        return { rows, version };
      }
      assert(page.rows.length && page.next === rows.length && rows.length < total);
      cursor = { libraryVersion: version };
    }
  }
  async function choices() {
    stage?.("live taxonomy or folder inventory");
    const tags = await list("tags"),
      folders = await list("collections");
    assert.equal(tags.version, folders.version);
    return {
      ...reviewTopicVocabulary(vocabulary, { complete: true, tags: tags.rows.map((row) => row.tag) }),
      collections: folders.rows,
    };
  }
  if (mode === "choices") {
    const options = await choices();
    save("choices", { scope, ...options });
    return {
      status: "choices",
      topics: options.eligibleTopics.length,
      markers: options.workflowMarkers.length,
      collections: options.collections.length,
    };
  }
  const plan = { scope, ...work };
  async function recheck() {
    const live = await choices();
    stage?.("scientific tag eligibility");
    assert(decision.topics.every((t) => live.eligibleTopics.some((x) => x.name === t.name)));
    stage?.("selected collection identity");
    if (decision.collection !== null)
      assert(
        live.collections.some(
          ({ id, name, parent }) =>
            id === decision.collection.id && name === decision.collection.name && parent === decision.collection.parent,
        ),
      );
  }
  await recheck();
  const { action, tags } = plan;
  const { collection, repair } = decision;
  let step = 0;
  async function change(action) {
    const startedAt = new Date();
    // Match the provider's existing review window.
    const expiresAt = new Date(+startedAt + 600000).toISOString();
    const request = { scope, action, startedAt: startedAt.toISOString(), expiresAt, unresolved: [] };
    const capture = { tools, capabilities };
    if (action.kind === "import_article") {
      stage?.("duplicate scan");
      capture.inventory = await call("library_inventory", { ...args, fields: action.fields });
      if (unpack(capture.inventory).matches?.length) {
        stage?.("possible duplicate found");
        save("possible-duplicate", { request, inventory: capture.inventory });
        throw Error("possible duplicate");
      }
      review("inventory", request, capture);
    }
    stage?.(action.kind + " preview");
    capture.preview = await call("library_preview", { ...args, action, expiresAt });
    review("preview", request, capture);
    const { plan: proposal, digest } = unpack(capture.preview);
    // Missing metadata can be filled in the desktop between import and readback.
    if (action.kind === "repair_article") {
      stage?.("repair would overwrite a populated field");
      for (const [field, prior] of Object.entries(proposal.before.fields)) {
        assert(prior === null || prior === "" || (field === "creators" && Array.isArray(prior) && prior.length === 0));
      }
    }
    if (action.kind === "membership") {
      const { id, name, parent } = proposal.before.collection;
      assert.deepEqual({ id, name, parent }, collection);
    }
    if (mode === "plan") {
      stage?.("saving the private plan in a fresh directory");
      save("preview", { request, capture });
      save("plan", plan);
      return;
    }
    const label = String(++step) + "-" + action.kind;
    stage?.(label + " intent");
    save(label + "-attempt", { request, capture });
    stage?.(label + " native approval or dispatch");
    capture.receipt = await call("library_apply", { ...args, digest });
    if (!capture.receipt.isError) stage?.(label + " provider journal verification");
    review("receipt", request, capture, journal);
    const receipt = unpack(capture.receipt);
    save(label + "-verified", receipt);
    return receipt.key;
  }
  if (mode === "plan") {
    await change(action);
    return { status: "planned" };
  }
  stage?.("plan drift or reused directory");
  assert.deepEqual(plan, read(join(directory, "plan.json")));
  save("started", { scope, planHash: hash(plan) });
  const id = await change(action);
  const expected = { ...action.fields, itemType: action.itemType };
  const applied = [];
  async function readback(filed) {
    stage?.("step " + step + " paper readback");
    const rows = (await list("papers")).rows;
    const record = rows.find((row) => row.id === id);
    assert(record && record.type === action.itemType);
    const input = { parent: id, parentRevision: record.revision };
    const paper = await get("library_paper", input);
    assert(paper.complete === true && paper.parent === id && paper.parentRevision === record.revision);
    for (const [key, value] of Object.entries(expected)) {
      // These two preprint fields are verified by the provider, outside the paper projection.
      if (!["repository", "archiveID"].includes(key)) assert.deepEqual(paper.metadata[key], value);
    }
    assert.deepEqual([...paper.tags].sort(), [...applied].sort());
    assert.deepEqual(paper.collections, filed ? [collection.id] : []);
    return record.revision;
  }
  let revision = await readback(false);
  if (repair !== null) {
    await change({ kind: "repair_article", id, revision, ...repair });
    Object.assign(expected, repair.fields);
    revision = await readback(false);
  }
  for (const tag of tags) {
    await recheck();
    await change({ kind: "add_tag", id, revision, tag });
    applied.push(tag);
    revision = await readback(false);
  }
  if (collection !== null) {
    await recheck();
    await change({ kind: "membership", id, revision, collection: collection.id, operation: "add" });
    revision = await readback(true);
  }
  const result = {
    status: "verified",
    scope,
    id,
    revision,
    tags,
    collection,
    repair: repair !== null,
    abstain: decision.abstain,
    pdf: "pending",
    steps: step,
    planHash: hash(plan),
  };
  stage?.("saving the final receipt");
  save("filed", result);
  return result;
}

if (import.meta.main) {
  let phase = "input";
  try {
    const [provider, mode, run, ...files] = process.argv.slice(2);
    assert(provider === "zotero" && ["choices", "plan", "file"].includes(mode) && isAbsolute(run));
    const directory = realpathSync(run);
    for (let p = directory; p !== dirname(p); p = dirname(p))
      assert(!lstatSync(join(p, ".git"), { throwIfNoEntry: false }));
    const intake = mode !== "choices";
    assert(files.length === (intake ? 2 : 0));
    const root = resolve(import.meta.dirname, "..");
    const settings = readDiscoverySettings();
    const vocabulary = loadTopicVocabulary(settings.topic_vocabulary_path, root);
    const [report, decision] = files.map(read);
    if (intake) assert(decision.provider === "zotero");
    const { withLocalSession } = await import("../../research-brief/scripts/zotero.mjs");
    const journal = join(homedir(), ".local/state/zotero-reviewed");
    const result = await withLocalSession(
      intake,
      (s) => {
        phase = s;
      },
      async (call, list) => {
        phase = mode;
        return filing({
          mode,
          call,
          tools: list,
          journal,
          directory,
          report,
          decision,
          vocabulary,
          intakeTag: settings.composition?.destination?.intake_tag,
          stage: (s) => {
            phase = s;
          },
        });
      },
    );
    console.log(
      JSON.stringify(
        mode === "file"
          ? {
              status: result.status,
              steps: result.steps,
              topics: result.tags.length - 1,
              collection: result.collection !== null,
              pdf: result.pdf,
            }
          : result,
      ),
    );
  } catch {
    console.error(
      "Stopped during " +
        phase +
        ". Check the private plan and step receipts. An attempt without verification needs reconciliation. Do not retry automatically.",
    );
    process.exitCode = 1;
  }
}
