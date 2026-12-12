#!/usr/bin/env node
// Plans the tool-managed ordinary list that seeds a topic's ReadCube recommendations from a tag. ReadCube's web client
// requests recommendations for a library or an ordinary list, not for a tag, so the skill keeps one list per seed tag
// whose members are exactly the papers carrying that tag, and passes it to the collector as TOPIC=LIST_ID.
//
//   node scripts/seed-lists.mjs plan INPUT_JSON     prints the plan; input: topic, library_id, tag_inventory, lists,
//                                                   list_members (fresh readcube plugin reads)
//   node scripts/seed-lists.mjs record INPUT_JSON   records the list a verified create-list receipt made; input:
//                                                   topic, library_id, receipt
//   node scripts/seed-lists.mjs retire INPUT_JSON   records, on the user's request, that a managed list is retired;
//                                                   input: library_id, list_id, reason
//
// No command calls ReadCube or any other service. The agent supplies the reads and applies a plan through the readcube
// plugin's guarded preview/confirm tools. The ledger of lists this tool created is a set of new, never-overwritten
// files in WORKFLOW_STATE_RUNS/seed-lists; a list's name alone never makes it tool-managed, and a retired list ID is
// never used again.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readDiscoverySettings } from "./discovery-window.mjs";
import { validateComposition } from "./workflow-settings-schema.mjs";

const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const text = (x) => typeof x === "string" && x.trim().length > 0;
const listId = (x) => typeof x === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(x);
const sorted = (ids) => [...ids].sort();
// The readcube plugin accepts at most 100 papers in one add-list-items or remove-list-items action.
const ACTION_LIMIT = 100;
const chunks = (ids) =>
  Array.from({ length: Math.ceil(ids.length / ACTION_LIMIT) }, (_, i) =>
    ids.slice(i * ACTION_LIMIT, (i + 1) * ACTION_LIMIT),
  );

export const managedListName = (seedTag) => `literature-scout managed seeds: ${seedTag}`;

function validLedger(ledger, libraryId) {
  check(Array.isArray(ledger), "seed_list_ledger_required");
  for (const e of ledger)
    check(
      object(e) &&
        e.schema_version === 1 &&
        ["created", "retired"].includes(e.kind) &&
        text(e.library_id) &&
        listId(e.list_id) &&
        (e.kind === "retired" || text(e.seed_tag)),
      "invalid_seed_list_ledger_entry",
    );
  const own = ledger.filter((e) => e.library_id === libraryId);
  const retired = new Set(own.filter((e) => e.kind === "retired").map((e) => e.list_id));
  return { own, retired };
}

/** Pure plan for one seed tag. Inputs are fresh reads: the readcube plugin's inventory_tags result, its list_lists
 * result, and (only when the ledger records an active list) its search_library result filtered to that list. */
export function planSeedList({ libraryId, topic, seedTag, ledger, inventory, lists, members }) {
  check(text(libraryId) && text(topic) && text(seedTag), "explicit_library_topic_and_seed_tag_required");
  const name = managedListName(seedTag);
  const { own, retired } = validLedger(ledger, libraryId);
  check(
    object(inventory) &&
      inventory.libraryId === libraryId &&
      inventory.scanComplete === true &&
      Array.isArray(inventory.tags),
    "complete_current_tag_inventory_required",
  );
  const unknownTags = new Set(Array.isArray(inventory.unknownTagRecordIds) ? inventory.unknownTagRecordIds : []);
  const tag = inventory.tags.find((t) => object(t) && t.name === seedTag);
  check(tag !== undefined, "seed_tag_absent_from_library");
  check(Array.isArray(tag.paperIds) && tag.paperIds.every(listId), "invalid_tag_inventory");
  check(tag.paperIds.length > 0, "seed_tag_has_no_papers");
  const tagged = new Set(tag.paperIds);
  check(
    Array.isArray(lists) &&
      lists.every(
        (l) => object(l) && listId(l.id) && l.collection_id === libraryId && l.deleted !== true && text(l.name),
      ),
    "current_list_inventory_required",
  );
  const active = own.filter((e) => e.kind === "created" && e.seed_tag === seedTag && !retired.has(e.list_id));
  check(active.length <= 1, "seed_list_ledger_ambiguous");
  const named = lists.filter((l) => l.name === name);
  check(!named.some((l) => retired.has(l.id)), "retired_seed_list_id");
  const base = {
    schema_version: 1,
    network_writes: false,
    library_id: libraryId,
    topic,
    seed_tag: seedTag,
    managed_list_name: name,
  };

  if (active.length === 0) {
    // A same-named list the tool did not record might be the user's own; it is never adopted or changed.
    check(named.length === 0, "managed_list_name_used_by_unrecorded_list");
    check(members === null, "list_members_only_for_recorded_list");
    return {
      ...base,
      status: "create",
      list_id: null,
      additions: sorted(tagged),
      removals: [],
      kept_unknown_tag_members: [],
      steps: [{ kind: "create-list", name }],
      collector_argument: null,
      next: "After a verified create-list receipt, run `record` with it, then `plan` again with fresh reads.",
    };
  }
  const id = active[0].list_id,
    current = lists.find((l) => l.id === id);
  check(current !== undefined, "recorded_seed_list_missing");
  check(current.name === name, "recorded_seed_list_renamed");
  check(named.length === 1, "managed_list_name_used_by_unrecorded_list");
  // The recorded list's members come from a search_library read filtered to that list; the first plan names it.
  if (members === null)
    return {
      ...base,
      status: "read_members",
      list_id: id,
      additions: [],
      removals: [],
      kept_unknown_tag_members: [],
      steps: [],
      collector_argument: null,
      next: "Read the list's members with search_library (filters.listIds [list_id], all other filters empty or null), then `plan` again with that result as list_members.",
    };
  check(
    object(members) &&
      members.libraryId === libraryId &&
      object(members.filters) &&
      JSON.stringify(members.filters.listIds) === JSON.stringify([id]) &&
      // Only the list filter: any other filter would hide members and turn them into missed removals.
      Object.entries(members.filters).every(
        ([k, v]) => k === "listIds" || (k === "tags" ? Array.isArray(v) && v.length === 0 : v === null),
      ) &&
      members.complete === true &&
      members.resultsTruncated === false &&
      Array.isArray(members.results) &&
      members.results.every((r) => object(r) && listId(r.id)),
    "complete_current_list_members_required",
  );
  const inList = new Set(members.results.map((r) => r.id));
  const additions = sorted([...tagged].filter((p) => !inList.has(p)));
  // A member whose tags could not be read is kept: an unknown tag field is not proof the tag was removed.
  const kept = sorted([...inList].filter((p) => !tagged.has(p) && unknownTags.has(p)));
  const removals = sorted([...inList].filter((p) => !tagged.has(p) && !unknownTags.has(p)));
  const steps = [
    ...chunks(additions).map((paperIds) => ({ kind: "add-list-items", listId: id, paperIds })),
    ...chunks(removals).map((paperIds) => ({ kind: "remove-list-items", listId: id, paperIds })),
  ];
  return {
    ...base,
    status: steps.length ? "sync" : "no_op",
    list_id: id,
    additions,
    removals,
    kept_unknown_tag_members: kept,
    steps,
    collector_argument: `${topic}=${id}`,
    next: steps.length
      ? "Preview and confirm each step, read the list's members back, then run `plan` again; pass the collector argument once it reports no_op."
      : "Pass the collector argument.",
  };
}

/** Pure: the ledger entry for the list a verified create-list receipt made. */
export function createdSeedListEntry({ libraryId, seedTag, ledger, receipt, recordedAt }) {
  check(text(libraryId) && text(seedTag) && text(recordedAt), "explicit_library_topic_and_seed_tag_required");
  const { own, retired } = validLedger(ledger, libraryId);
  const name = managedListName(seedTag);
  check(
    object(receipt) &&
      receipt.status === "verified" &&
      receipt.libraryId === libraryId &&
      object(receipt.action) &&
      receipt.action.kind === "create-list" &&
      receipt.action.name === name &&
      Array.isArray(receipt.before?.lists) &&
      Array.isArray(receipt.after?.lists),
    "verified_create_list_receipt_required",
  );
  const before = new Set(receipt.before.lists.map((l) => l?.id));
  const created = receipt.after.lists.filter((l) => object(l) && !before.has(l.id));
  check(created.length === 1 && created[0].name === name && listId(created[0].id), "created_list_not_identified");
  check(!own.some((e) => e.list_id === created[0].id), "seed_list_already_recorded");
  check(
    !own.some((e) => e.kind === "created" && e.seed_tag === seedTag && !retired.has(e.list_id)),
    "seed_list_already_active",
  );
  return {
    schema_version: 1,
    kind: "created",
    library_id: libraryId,
    seed_tag: seedTag,
    list_id: created[0].id,
    list_name: name,
    recorded_at: recordedAt,
  };
}

const ledgerDirectory = (settings) => {
  const runs = settings?.workflow_state?.runs;
  check(typeof runs === "string" && path.isAbsolute(runs), "absolute_workflow_state_runs_required");
  return path.join(runs, "seed-lists");
};
function readLedger(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(directory, f), "utf8")));
}
function writeEntry(directory, entry) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const fd = fs.openSync(path.join(directory, `${entry.kind}-${entry.list_id}.json`), "wx", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(entry, null, 2) + "\n");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function seedTagFor(settings, topic) {
  const configured = validateComposition(settings).collector.topics.find((t) => t.topic === topic);
  check(configured !== undefined, "topic_not_configured");
  check(configured.seed_tag !== null, "topic_has_no_seed_tag");
  return configured.seed_tag;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [command, file] = process.argv.slice(2);
    check(
      process.argv.length === 4 && ["plan", "record", "retire"].includes(command),
      "usage_seed_lists_command_input_json",
    );
    let input;
    try {
      input = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      throw new Error("input_file_unreadable");
    }
    check(object(input), "input_object_required");
    const settings = readDiscoverySettings(),
      directory = ledgerDirectory(settings),
      ledger = readLedger(directory);
    let output;
    if (command === "plan")
      output = planSeedList({
        libraryId: input.library_id,
        topic: input.topic,
        seedTag: seedTagFor(settings, input.topic),
        ledger,
        inventory: input.tag_inventory,
        lists: input.lists,
        members: input.list_members,
      });
    else if (command === "record") {
      output = createdSeedListEntry({
        libraryId: input.library_id,
        seedTag: seedTagFor(settings, input.topic),
        ledger,
        receipt: input.receipt,
        recordedAt: new Date().toISOString(),
      });
      writeEntry(directory, output);
    } else {
      check(text(input.library_id) && listId(input.list_id) && text(input.reason), "explicit_list_and_reason_required");
      const { own, retired } = validLedger(ledger, input.library_id);
      check(
        own.some((e) => e.kind === "created" && e.list_id === input.list_id),
        "seed_list_not_recorded",
      );
      check(!retired.has(input.list_id), "seed_list_already_retired");
      output = {
        schema_version: 1,
        kind: "retired",
        library_id: input.library_id,
        list_id: input.list_id,
        reason: input.reason,
        recorded_at: new Date().toISOString(),
      };
      writeEntry(directory, output);
    }
    console.log(JSON.stringify(output, null, 2));
  } catch (error) {
    // Codes only; identifiers and paths are not echoed.
    console.error(error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : "seed_lists_failed");
    process.exitCode = 1;
  }
}
