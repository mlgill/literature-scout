# ReadCube discovery and ranking

This file belongs to the [optional ReadCube route](../SKILL.md#optional-readcube-integration) for an agent that already has that private integration. Native recommendations are disabled. Topic search through this provider is unavailable. Never substitute a library search or a different provider. No file, setting or library connection activates a tool.

## Offline batches

The [multi-source workflow](multi-discovery.md) reads a permitted existing candidates.json locally through its `readcube` source key. It makes no vendor call and claims no native recommendation access. Add the key beside the other sources:

```json
"readcube": {"file":"/private/example/candidates.json"}
```

A batch requires observed_at, source_runs and candidates matching the offline batch schema. Retain the input to resolve topic, query and list provenance. Search results and previously authorized recommendations keep their original channels. Source labels preserve evidence only. An unavailable batch never authorizes a collection request.

The vetted item from the multi-source handoff is only for Zotero. For ReadCube intake, start [coordinated intake](coordinated-intake.md) separately with a collector batch containing `source_runs` and `candidates`.

## MCP contract

Only for isolated tests until separately authorized. The host supplies an already scoped MCP client to scripts/readcube-recommendations.mjs. No command starts it. The host owns the connection and consent for the exact request. Without explicit authorization return unavailable. Require both listTools and get_status.implemented to advertise get_native_list_recommendations. Pass only libraryId, ordinary listId, inclusive ISO days from and through, pageSize (1–100), maxPages (1–50) and maxResults (1–5000).

Expect one JSON text result, schemaVersion 1, source readcube_native, matching scope, requestedWindow, effectivePreset set to `anytime`, coverage, status, failure and ordered candidates. Return unavailable for missing capability or provider unavailability, failed for tool errors or incompatible receipts, partial for incomplete evidence, empty only after confirmed exhaustion. A no_verified_in_range receipt contains unscreened observations. Independently verify first publication before eligibility. Never retry, file or sync from this interface.

## Offline ranking

The ranking helper is `plugins/literature-scout/scripts/discovery-rank.py`, a standard-library PEP 723 script. Its explicit arguments are:

```text
python3 plugins/literature-scout/scripts/discovery-rank.py --library CURRENT_LIBRARY_JSON --candidates CANDIDATES_JSON --profile TOPIC=LIST_ID [--profile TOPIC=LIST_ID ...] --start YYYY-MM-DD --end YYYY-MM-DD --limit REVIEW_POOL_SIZE --output NEW_OUTPUT_JSON
```

The review-pool size is a collection budget, not an import quota. Pass the same centrally derived start/end; this helper uses the source-controlled discovery-window helper and explicit settings path, and final eligibility goes through the coordinator. The library input must represent a complete fresh connector scan; preserve the helper's required input schema. Selected profiles require current ordinary-list membership; do not use the retired IDs or represent smart-list results as ordinary memberships. This optional lexical helper is not required for abstract review using the private profile and the accepted baseline (`workflow_state.accepted_baseline`). Read its schema/tests before preparing inputs. Merge exact-date evidence without erasing original source observations.

## Seed lists from tags

Only for separately requested maintenance. A topic whose settings name a `seed_tag` is seeded from one tool-managed ordinary list per tag, named `literature-scout managed seeds: TAG`, whose members are exactly the library papers carrying that tag. The user keeps organizing by tags; the list exists only for recommendations and is never an intake destination. `scripts/seed-lists.mjs` plans the list from fresh reads and keeps a ledger of the lists it created as new, never-overwritten files in `WORKFLOW_STATE_RUNS/seed-lists/` (the directory named by `workflow_state.runs`). It makes no network or library call. A list counts as tool-managed only through a ledger entry made from a verified `create-list` receipt; a matching name never establishes ownership, and a retired list ID is never used again.

Run these steps only with explicit maintenance approval, from this skill's directory using the active [settings file](installation.md#settings-file), for each topic whose `seed_tag` is not null. Save every input, preview and receipt in the private run directory.

1. Read the library with the `readcube` plugin: `inventory_tags` (`libraryId`, `pageSize`, `maxPages`) and `list_lists` (`libraryId`).
2. Write an input JSON with `topic` (the topic's `topic` value), `library_id`, `tag_inventory` (the unchanged `inventory_tags` result), `lists` (the unchanged `list_lists` result) and `list_members: null`, and run `node scripts/seed-lists.mjs plan INPUT_JSON`. The seed tag comes from settings, not from the input.
3. If the plan's `status` is `read_members`, read the managed list's members with `search_library` (`filters.listIds` `[LIST_ID]` from the plan, `tags` `[]`, every other filter `null`, `maxResults` 10000), put the unchanged result in `list_members`, and run `plan` again.
4. `create`: preview `preview_organization_change` with exactly the plan's `create-list` step and confirm it with `confirm_organization_change`. If the receipt's `status` is `verified`, run `node scripts/seed-lists.mjs record INPUT_JSON` with `topic`, `library_id` and the unchanged `receipt`; it identifies the created list from the receipt's before and after list inventories and writes the ledger entry. Then return to step 1. If the receipt is not `verified`, stop for this topic: run `reconcile_organization_receipt` on it and report; never create the list again, because a second list of the same name cannot be told apart from the first.
5. `sync`: preview and confirm each step in order (`add-list-items`, then `remove-list-items`, at most 100 papers each). Stop for this topic at the first receipt that is not `verified`, reconcile it, and report; never retry an unknown write. After the last step, return to step 1 with fresh reads.
6. `no_op`: the list's members, read back by `search_library`, equal the papers carrying the tag. Retain the plan as evidence.

Report `kept_unknown_tag_members` when it is not empty: those members' tag fields could not be read, so they were kept rather than removed. The plan refuses, and makes no step, in these cases. Skip that topic and report the code:

| Refusal | Meaning | What to do |
| --- | --- | --- |
| `seed_tag_absent_from_library`, `seed_tag_has_no_papers` | No paper in the library carries the configured tag. | Ask whether the tag in settings is right. Do not create the tag. |
| `managed_list_name_used_by_unrecorded_list` | A list with the managed name exists that the tool did not record creating. | Do not adopt, rename or delete it. Ask the user; they may rename their list. |
| `recorded_seed_list_missing` | The recorded list was deleted. | Never reuse its ID. If the user asks, run `seed-lists.mjs retire` with `library_id`, `list_id` and their `reason`; the next plan creates a new list. |
| `recorded_seed_list_renamed` | The recorded list has another name now. | Ask the user whether to rename it back with a guarded `rename-list` or to retire it. |
| `retired_seed_list_id` | A list with the managed name carries a retired ID. | Do not use it; report it to the user. |
| `seed_list_ledger_ambiguous`, `invalid_seed_list_ledger_entry` | The ledger records more than one active list for the tag, or an entry is malformed. | Make no writes; report it for investigation. Never edit or delete ledger files to clear it. |
| `complete_current_tag_inventory_required`, `current_list_inventory_required`, `complete_current_list_members_required` | A read was incomplete or does not match the library. | Read once more after other work; if still incomplete, report. |

The managed list is never deleted by this workflow. Removing it, or retiring a seed tag, is a separate user request.

## Scite seeds

Prefer the available Scite MCP tools when their results are sufficient, following [service-connections.md](service-connections.md). Do not invoke the local collector to repeat adequate MCP results. For incoming one-hop citations through the local collector, use `node scripts/scite-discovery.mjs SEEDS_JSON NEW_OUTPUT_JSON MAX_EDGES_PER_SEED RUN_END_YYYY-MM-DD mcp-only`. This sends the selected seeds to Scite’s MCP endpoint. Only when a needed recommendation capability is unavailable through MCP, use `node scripts/scite-discovery.mjs SEEDS_JSON NEW_OUTPUT_JSON MAX_EDGES_PER_SEED RUN_END_YYYY-MM-DD api-recommendations "SPECIFIC_CAPABILITY_OR_INFORMATION_GAP"`. The explicit run end and central months derive the same screening window used by the coordinator. The API-only mode requires that reason, records it in each source receipt, and does not repeat citation-graph calls. Transport mode has no default; invocations lacking run end are rejected.

Seeds are explicit objects with `doi`, `title`, and `topic`, selected for relevance from verified current interest-list members. Supply `SCOUT_SCITE_API_KEY` in the environment. The script excludes each seed from its own results and records which seed found each candidate and how complete the citation graph was. Run `node --test scripts/scite-discovery.test.mjs` from this skill directory after edits.

Merge its `candidates` with other authorized batches while preserving every observation. Scite dates may be year-only placeholders; the collector deliberately leaves the exact date unverified. Obtain official first-posted dates for the shortlist, including related preprints of journal papers. Incoming graphs are bounded and can favor provider ordering, not recency. Do not describe these samples as a complete set of new citing papers. Authentication/permission/rate-limit errors stop collection without retry. Source errors are retained rather than represented as empty results.
