# Local collector and ranking

Run the collector from this skill's directory (the one holding `SKILL.md`), in a plugin install or a checkout; it needs Node.js 22.18 or later and no `npm` step. Run the ranking helper from the repository root. Set `READCUBE_WORKFLOW_SETTINGS` to the absolute path of the user's private settings file. A new user makes it from `workflow-settings.example.json`, the template beside `SKILL.md`; `plugins/literature-scout/config/example-mac/workflow.json` is a filled-in sample of the service-host files, showing how they fit together. Neither example is selected automatically.

Read the current script and tests before modifying or running it. The read-only collector is `scripts/dimensions-pilot.ts`. Node.js 22.18 and later run TypeScript files directly by stripping the type annotations, so no loader or build step is needed. Its cookie jar is a copy of the `tough-cookie` npm release in `scripts/vendor/`; `scripts/vendor/source.json` records the release, its hashes and the one changed import line.

```text
node scripts/dimensions-pilot.ts ITEM_REF VAULT_REF LIBRARY_ID TOPIC=LIST_ID [TOPIC=LIST_ID ...] YYYY-MM-DD YYYY-MM-DD NEW_PRIVATE_OUTPUT_DIRECTORY
```

`ITEM_REF` is the 26-character ID of your existing ReadCube Login item in 1Password; `VAULT_REF` is the 26-character ID of the vault containing that item. Obtain both from an approved private reference note or authorized 1Password item metadata, not from the Scite or PocketBase account references. Keep these non-secret IDs in that private note outside `workflow-settings.json`; they are command-line inputs, not supported settings keys. Never put the item's username, password or a token in the command. Before collection, use the `readcube` plugin's live MCP library list to resolve `LIBRARY_ID` to your personal library (My Papers; its provider name can be null); do not reuse a sample or remembered ID. `LIBRARY_ID` is also a command-line input, not a settings key. The [request form](composable-workflows.md#one-off-discovery-and-additions) uses the same three inputs.

All arguments are explicit. First run `node scripts/discovery-window.mjs RUN_END_YYYY-MM-DD` and use its `start` and `end`; the collector rejects a supplied start conflicting with central `discovery.lookback_months`. Give one `TOPIC=LIST_ID` argument for each topic in `composition.collector.topics`, where `TOPIC` is the topic's `topic` value and `LIST_ID` is the ordinary list that seeds its recommendations, for example `protein_design=LIST_ID enzyme_kinetics=none`. The order does not matter. The collector stops if a configured topic has no argument, an argument names a topic that is not configured, or a topic is named twice. For a topic with `list` in settings, pass that list after its fresh identity check. For a topic with `seed_tag`, pass the managed list that [seed lists from tags](#seed-lists-from-tags) reported as `no_op`. Pass `TOPIC=none` only for a topic with neither (report it as "recommendations not configured") or a seed tag whose sync was refused (report the refusal code); this omits that topic's recommendation route while keeping its search, and the collector's printed summary and `candidates.json` list it under `recommendations_not_requested`. In this command the arguments replace the topics' `list` values in settings. Never substitute smart-list IDs into an unverified ordinary-list recommendation route. Supplied ordinary lists must pass a fresh identity/deletion check. Recommendations resolve to last-year when the setting is at most 12 months, otherwise Published anytime; the exact configured window is applied during first-publication screening. The collector reads the item's `username` and `password` fields in memory with this skill's bundled credential reader (`scripts/onepassword-reader.mjs`, configured by `credential_reader` in the settings). It collects `composition.collector.max_pages` pages per topic and route, `composition.collector.page_size` results per request, and writes a new `candidates.json`. A partial or failed source remains explicitly partial. Do not add job timeouts or automatic retry loops.

ReadCube's web client sends Published anytime without a `from_date` parameter and Published last year with a one-calendar-year offset, so anytime omits `from_date` and last-year supplies run-end-minus-12-months. The source comment in `scripts/dimensions-pilot.ts` names the client code this was read from. Receipts distinguish the resolved coarse option from the exact screening window. Preserve all observations, including outside/unknown dates; none qualify without the coordinator's verified first-date gate.

The topics, their search queries and their recommendation seeds (`list` or `seed_tag`) are `composition.collector.topics` in settings. The recommendation route uses the lists given in the `TOPIC=LIST_ID` arguments; ReadCube's web client requests recommendations for a library (`/items/recommendations`) or an ordinary list (`/collections/LIBRARY/lists/LIST/recommendations`) and has no tag or smart-list form. Date fields returned by the gateway are often only year/month: independently enrich shortlisted dates before the age gate. Both recommendation and search outputs need deduplication and abstract screening.

The ranking helper is `plugins/literature-scout/scripts/discovery-rank.py`, a standard-library PEP 723 script. Its explicit arguments are:

```text
uv run plugins/literature-scout/scripts/discovery-rank.py --library CURRENT_LIBRARY_JSON --candidates CANDIDATES_JSON --profile TOPIC=LIST_ID [--profile TOPIC=LIST_ID ...] --start YYYY-MM-DD --end YYYY-MM-DD --limit REVIEW_POOL_SIZE --output NEW_OUTPUT_JSON
```

The review-pool size is a collection budget, not an import quota. Pass the same centrally derived start/end; this helper uses the source-controlled discovery-window helper and explicit settings path, and final eligibility goes through the coordinator. The library input must represent a complete fresh connector scan; preserve the helper's required input schema. Selected profiles require current ordinary-list membership; do not use the retired IDs or represent smart-list results as ordinary memberships. This optional lexical helper is not required for abstract review using the private profile and the accepted baseline (`workflow_state.accepted_baseline`). Read its schema/tests before preparing inputs. Merge exact-date evidence without erasing original source observations.

Regression checks: `node --test scripts/dimensions-pilot.test.ts` from this skill's directory, and from the repository root:

```text
uv run plugins/literature-scout/scripts/test-discovery-rank.py
```

The feed collector and its tests remain historical pilot artifacts, not active dependencies. No connector deployment is implied by this local workflow. The live skill uses guarded MCP tools for imports/membership; the collector itself never writes to ReadCube.

## Seed lists from tags

ReadCube recommends from an ordinary list, so a topic whose settings name a `seed_tag` is seeded from one tool-managed ordinary list per tag, named `literature-scout managed seeds: TAG`, whose members are exactly the library papers carrying that tag. The user keeps organizing by tags; the list exists only for recommendations and is never an intake destination. `scripts/seed-lists.mjs` plans the list from fresh reads and keeps a ledger of the lists it created as new, never-overwritten files in `WORKFLOW_STATE_RUNS/seed-lists/` (the directory named by `workflow_state.runs`). It makes no network or library call. A list counts as tool-managed only through a ledger entry made from a verified `create-list` receipt; a matching name never establishes ownership, and a retired list ID is never used again.

Run these steps before the collector, from this skill's directory with `READCUBE_WORKFLOW_SETTINGS` set, for each topic whose `seed_tag` is not null. Save every input, preview and receipt in the private run directory.

1. Read the library with the `readcube` plugin: `inventory_tags` (`libraryId`, `pageSize`, `maxPages`) and `list_lists` (`libraryId`).
2. Write an input JSON with `topic` (the topic's `topic` value), `library_id`, `tag_inventory` (the unchanged `inventory_tags` result), `lists` (the unchanged `list_lists` result) and `list_members: null`, and run `node scripts/seed-lists.mjs plan INPUT_JSON`. The seed tag comes from settings, not from the input.
3. If the plan's `status` is `read_members`, read the managed list's members with `search_library` (`filters.listIds` `[LIST_ID]` from the plan, `tags` `[]`, every other filter `null`, `maxResults` 10000), put the unchanged result in `list_members`, and run `plan` again.
4. `create`: preview `preview_organization_change` with exactly the plan's `create-list` step and confirm it with `confirm_organization_change`. If the receipt's `status` is `verified`, run `node scripts/seed-lists.mjs record INPUT_JSON` with `topic`, `library_id` and the unchanged `receipt`; it identifies the created list from the receipt's before and after list inventories and writes the ledger entry. Then return to step 1. If the receipt is not `verified`, stop for this topic: run `reconcile_organization_receipt` on it and report; never create the list again, because a second list of the same name cannot be told apart from the first.
5. `sync`: preview and confirm each step in order (`add-list-items`, then `remove-list-items`, at most 100 papers each). Stop for this topic at the first receipt that is not `verified`, reconcile it, and report; never retry an unknown write. After the last step, return to step 1 with fresh reads.
6. `no_op`: the list's members, read back by `search_library`, equal the papers carrying the tag. Pass the plan's `collector_argument` (`TOPIC=LIST_ID`) to the collector.

Report `kept_unknown_tag_members` when it is not empty: those members' tag fields could not be read, so they were kept rather than removed. The plan refuses, and makes no step, in these cases. Pass `TOPIC=none` for that topic in this run and report the code:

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

Prefer the available Scite MCP tools when their results are sufficient, following [service-connections.md](service-connections.md). Do not invoke the local collector to repeat adequate MCP results. For incoming one-hop citations through the local collector, use `node scripts/scite-discovery.mjs SEEDS_JSON NEW_OUTPUT_JSON MAX_EDGES_PER_SEED RUN_END_YYYY-MM-DD mcp-only`; this mode makes no direct API calls. Only when a needed recommendation capability is unavailable through MCP, use `node scripts/scite-discovery.mjs SEEDS_JSON NEW_OUTPUT_JSON MAX_EDGES_PER_SEED RUN_END_YYYY-MM-DD api-recommendations "SPECIFIC_CAPABILITY_OR_INFORMATION_GAP"`. The explicit run end and central months derive the same screening window used by Dimensions and the coordinator. The API-only mode requires that reason, records it in each source receipt, and does not repeat citation-graph calls. Transport mode has no default; invocations lacking run end are rejected.

Seeds are explicit objects with `doi`, `title`, and `topic`, selected for relevance from verified current interest-list members. The script reads the central credential reference, removes seed-self results, and retains seed provenance and incomplete graph coverage. It never writes to ReadCube or scite collections. Run `node --test scripts/scite-discovery.test.mjs` from this skill directory after edits.

Merge its `candidates` with the Dimensions candidate file while preserving every observation. Scite dates may be year-only placeholders; the collector deliberately leaves the exact date unverified. Obtain official first-posted dates for the shortlist, including related preprints of journal papers. Incoming graphs are bounded and can favor provider ordering, not recency. Do not describe these samples as a complete set of new citing papers. Authentication/permission/rate-limit errors stop collection without retry. Source errors are retained rather than represented as empty results.
