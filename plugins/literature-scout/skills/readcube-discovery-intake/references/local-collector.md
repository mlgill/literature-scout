# Local collector and ranking

Run the collector from this skill's directory (the one holding `SKILL.md`), in a plugin install or a checkout; it needs Node.js 22.18 or later and no `npm` step. Run the ranking helper from the repository root. Set `READCUBE_WORKFLOW_SETTINGS` to the absolute path of the user's private settings file. A new user makes it from `workflow-settings.example.json`, the template beside `SKILL.md`; `plugins/literature-scout/config/example-mac/workflow.json` is a filled-in sample of the service-host files, showing how they fit together. Neither example is selected automatically.

Read the current script and tests before modifying or running it. The read-only collector is `scripts/dimensions-pilot.ts`. Node.js 22.18 and later run TypeScript files directly by stripping the type annotations, so no loader or build step is needed. Its cookie jar is a copy of the `tough-cookie` npm release in `scripts/vendor/`; `scripts/vendor/source.json` records the release, its hashes and the one changed import line.

```text
node scripts/dimensions-pilot.ts ITEM_REF VAULT_REF LIBRARY_ID TOPIC=LIST_ID [TOPIC=LIST_ID ...] YYYY-MM-DD YYYY-MM-DD NEW_PRIVATE_OUTPUT_DIRECTORY
```

All arguments are explicit. First run `node scripts/discovery-window.mjs RUN_END_YYYY-MM-DD` and use its `start` and `end`; the collector rejects a supplied start conflicting with central `discovery.lookback_months`. Give one `TOPIC=LIST_ID` argument for each topic in `composition.collector.topics`, where `TOPIC` is the topic's `topic` value and `LIST_ID` is the ordinary list that seeds its recommendations, for example `protein_design=LIST_ID enzyme_kinetics=none`. The order does not matter. The collector stops if a configured topic has no argument, an argument names a topic that is not configured, or a topic is named twice. Pass `TOPIC=none` for a topic with no current ordinary list; this omits that topic's recommendation route while keeping its search. In this command the arguments replace the topics' `list` values in settings. Never substitute smart-list IDs into an unverified ordinary-list recommendation route. Supplied ordinary lists must pass a fresh identity/deletion check. Recommendations resolve to last-year when the setting is at most 12 months, otherwise Published anytime; the exact configured window is applied during first-publication screening. Obtain the two existing 1Password reference IDs from authorized local configuration, never a password/token. The collector reads the item's `username` and `password` fields in memory with this skill's bundled credential reader (`scripts/onepassword-reader.mjs`, configured by `credential_reader` in the settings). It collects `composition.collector.max_pages` pages per topic and route, `composition.collector.page_size` results per request, and writes a new `candidates.json`. A partial or failed source remains explicitly partial. Do not add job timeouts or automatic retry loops.

ReadCube's web client sends Published anytime without a `from_date` parameter and Published last year with a one-calendar-year offset, so anytime omits `from_date` and last-year supplies run-end-minus-12-months. The source comment in `scripts/dimensions-pilot.ts` names the client code this was read from. Receipts distinguish the resolved coarse option from the exact screening window. Preserve all observations, including outside/unknown dates; none qualify without the coordinator's verified first-date gate.

The topics and their search queries are `composition.collector.topics` in settings. The recommendation route uses the lists given in the `TOPIC=LIST_ID` arguments. Date fields returned by the gateway are often only year/month: independently enrich shortlisted dates before the age gate. Both recommendation and search outputs need deduplication and abstract screening.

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

## Scite seeds

Prefer the available Scite MCP tools when their results are sufficient, following [service-connections.md](service-connections.md). Do not invoke the local collector to repeat adequate MCP results. For incoming one-hop citations through the local collector, use `node scripts/scite-discovery.mjs SEEDS_JSON NEW_OUTPUT_JSON MAX_EDGES_PER_SEED RUN_END_YYYY-MM-DD mcp-only`; this mode makes no direct API calls. Only when a needed recommendation capability is unavailable through MCP, use `node scripts/scite-discovery.mjs SEEDS_JSON NEW_OUTPUT_JSON MAX_EDGES_PER_SEED RUN_END_YYYY-MM-DD api-recommendations "SPECIFIC_CAPABILITY_OR_INFORMATION_GAP"`. The explicit run end and central months derive the same screening window used by Dimensions and the coordinator. The API-only mode requires that reason, records it in each source receipt, and does not repeat citation-graph calls. Transport mode has no default; invocations lacking run end are rejected.

Seeds are explicit objects with `doi`, `title`, and `topic`, selected for relevance from verified current interest-list members. The script reads the central credential reference, removes seed-self results, and retains seed provenance and incomplete graph coverage. It never writes to ReadCube or scite collections. Run `node --test scripts/scite-discovery.test.mjs` from this skill directory after edits.

Merge its `candidates` with the Dimensions candidate file while preserving every observation. Scite dates may be year-only placeholders; the collector deliberately leaves the exact date unverified. Obtain official first-posted dates for the shortlist, including related preprints of journal papers. Incoming graphs are bounded and can favor provider ordering, not recency. Do not describe these samples as a complete set of new citing papers. Authentication/permission/rate-limit errors stop collection without retry. Source errors are retained rather than represented as empty results.
