// Catches: a topic's tag-seeded recommendation list planned with the wrong members (recommendations would come from
// papers the user did not tag, or miss tagged ones), and the plan adopting and rewriting a list of the managed name
// that the tool did not create, which could be the user's own list. Inputs have the shapes the readcube plugin's
// inventory_tags, list_lists and search_library tools return; the commands make no network call.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const command = fileURLToPath(new URL("./seed-lists.mjs", import.meta.url));
const library = "11111111-1111-4111-8111-111111111111";
const name = "literature-scout managed seeds: protein-design";

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "seed-lists-test-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const settings = JSON.parse(fs.readFileSync(new URL("../workflow-settings.example.json", import.meta.url), "utf8"));
  settings.workflow_state.runs = path.join(root, "runs");
  fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify(settings));
  let n = 0;
  return (subcommand, input) => {
    const file = path.join(root, `input-${n++}.json`);
    fs.writeFileSync(file, JSON.stringify(input));
    const result = spawnSync(process.execPath, [command, subcommand, file], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, READCUBE_WORKFLOW_SETTINGS: path.join(root, "settings.json") },
    });
    return { ...result, json: result.status === 0 ? JSON.parse(result.stdout) : null };
  };
}
const inventory = (paperIds) => ({
  libraryId: library,
  complete: true,
  scanComplete: true,
  unknownTagRecordIds: [],
  tags: [
    { name: "enzyme-kinetics", count: 1, paperIds: ["paper-9"] },
    { name: "protein-design", count: paperIds.length, paperIds },
  ],
});
const list = (id, listName) => ({ id, collection_id: library, name: listName, deleted: false, parent_id: null });

test("a seed tag with papers and no managed list yet plans the list's creation and every tagged paper", (t) => {
  const run = setup(t);
  const plan = run("plan", {
    topic: "protein_design",
    library_id: library,
    tag_inventory: inventory(["paper-2", "paper-1"]),
    lists: [list("users-own-list", "Protein design reading")],
    list_members: null,
  });
  assert.equal(plan.status, 0, plan.stderr);
  assert.equal(plan.json.status, "create");
  assert.deepEqual(plan.json.steps, [{ kind: "create-list", name }]);
  assert.deepEqual(plan.json.additions, ["paper-1", "paper-2"]);
  assert.equal(plan.json.collector_argument, null);
  assert.equal(plan.json.network_writes, false);
});

test("a recorded managed list whose members differ from the tag gets exactly the missing papers added and the untagged removed", (t) => {
  const run = setup(t);
  const managed = "22222222-2222-4222-8222-222222222222";
  // The list is tool-managed because a verified create-list receipt was recorded, not because of its name.
  const recorded = run("record", {
    topic: "protein_design",
    library_id: library,
    receipt: {
      status: "verified",
      libraryId: library,
      action: { kind: "create-list", name },
      before: { lists: [list("users-own-list", "Protein design reading")], papers: [] },
      after: { lists: [list("users-own-list", "Protein design reading"), list(managed, name)], papers: [] },
    },
  });
  assert.equal(recorded.status, 0, recorded.stderr);
  const plan = run("plan", {
    topic: "protein_design",
    library_id: library,
    tag_inventory: inventory(["paper-1", "paper-2"]),
    lists: [list("users-own-list", "Protein design reading"), list(managed, name)],
    list_members: {
      libraryId: library,
      filters: { listIds: [managed] },
      complete: true,
      resultsTruncated: false,
      results: [{ id: "paper-2" }, { id: "paper-3" }],
    },
  });
  assert.equal(plan.status, 0, plan.stderr);
  assert.equal(plan.json.status, "sync");
  assert.deepEqual(plan.json.steps, [
    { kind: "add-list-items", listId: managed, paperIds: ["paper-1"] },
    { kind: "remove-list-items", listId: managed, paperIds: ["paper-3"] },
  ]);
  assert.equal(plan.json.collector_argument, `protein_design=${managed}`);
});

test("a list with the managed name that the tool did not create is refused, not adopted", (t) => {
  const run = setup(t);
  const plan = run("plan", {
    topic: "protein_design",
    library_id: library,
    tag_inventory: inventory(["paper-1"]),
    lists: [list("33333333-3333-4333-8333-333333333333", name)],
    list_members: null,
  });
  assert.equal(plan.status, 1);
  assert.equal(plan.stdout, "");
  assert.equal(plan.stderr.trim(), "managed_list_name_used_by_unrecorded_list");
});
