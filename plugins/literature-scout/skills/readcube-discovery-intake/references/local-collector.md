# Local collector and ranking

Run from the root of this repository. Set `READCUBE_WORKFLOW_SETTINGS` to the absolute path of the machine's authoritative `workflow.json` (a private copy of `plugins/literature-scout/config/example-mac/workflow.json`), or the installed settings verified to match it. Examples are for other installations and are never selected automatically.

Read the current script and tests before modifying or running it. The read-only collector is `scripts/dimensions-pilot.ts`; run with the installed Node runtime supporting TypeScript stripping:

```text
node scripts/dimensions-pilot.ts ITEM_REF VAULT_REF LIBRARY_ID AGENTS_LIST_ID RETROSYNTHESIS_LIST_ID YYYY-MM-DD YYYY-MM-DD NEW_PRIVATE_OUTPUT_DIRECTORY
```

All arguments are explicit. First run `node plugins/literature-scout/skills/readcube-discovery-intake/scripts/discovery-window.mjs RUN_END_YYYY-MM-DD` and use its `start` and `end`; the collector rejects a supplied start conflicting with central `discovery.lookback_months` (currently 24 months, two years). Pass `none` for either retired/unselected ordinary recommendation list; this explicitly omits that recommendation route while retaining topic searches. The previous Scientific Agents and Retrosynthesis ordinary lists no longer exist. Never substitute smart-list IDs into an unverified ordinary-list recommendation route. Supplied ordinary lists must pass a fresh identity/deletion check. Recommendations resolve to last-year when the setting is at most 12 months, otherwise Published anytime; the exact configured window is applied during first-publication screening. Obtain the two existing 1Password reference IDs from authorized local configuration, never a password/token. The collector reads the item's `username` and `password` fields in memory with this skill's bundled credential reader (`scripts/onepassword-reader.mjs`, configured by `credential_reader` in the settings). It collects two pages per topic and route, ten results per request, and writes a new `candidates.json`. A partial or failed source remains explicitly partial. Do not add job timeouts or automatic retry loops.

Verified native semantics (2026-10-04): ReadCube's public `chunk-J2MQ462C.js` binds Published anytime to `{from_date:null}`, removing that route parameter, and Published last year to a one-calendar-year offset. `getItemsParams$` only converts a present `from_date` to ISO; `chunk-2M5BD7G4.js` forwards supplied recommendation parameters. Thus anytime omits `from_date`; last-year supplies run-end-minus-12-months. Receipts distinguish the resolved coarse option from the exact screening window. Preserve all observations, including outside/unknown dates; none qualify without the coordinator's verified first-date gate.

The built-in topic queries cover scientific agents, AI scientists and autonomous research; and retrosynthesis with language models, agents or reasoning. The recommendation route uses the explicit interest lists. Date fields returned by the gateway are often only year/month: independently enrich shortlisted dates before the age gate. Both recommendation and search outputs need deduplication and abstract screening.

The ranking helper is `plugins/literature-scout/scripts/discovery-rank.py`, a standard-library PEP 723 script. Its explicit arguments are:

```text
uv run plugins/literature-scout/scripts/discovery-rank.py --library CURRENT_LIBRARY_JSON --candidates CANDIDATES_JSON --profile scientific_agents=AGENTS_LIST_ID --profile retrosynthesis=RETROSYNTHESIS_LIST_ID --start YYYY-MM-DD --end YYYY-MM-DD --limit REVIEW_POOL_SIZE --output NEW_OUTPUT_JSON
```

The review-pool size is a collection budget, not an import quota. Pass the same centrally derived start/end; this helper uses the source-controlled discovery-window helper and explicit settings path, and final eligibility goes through the coordinator. The library input must represent a complete fresh connector scan; preserve the helper's required input schema. Selected profiles require current ordinary-list membership; do not use the retired IDs or represent smart-list results as ordinary memberships. This optional lexical helper is not required for abstract review using the private profile and accepted first-round set. Read its schema/tests before preparing inputs. Merge exact-date evidence without erasing original source observations.

Regression checks from the checkout:

```text
node --test scripts/dimensions-pilot.test.ts
uv run plugins/literature-scout/scripts/test-discovery-rank.py
```

The feed collector and its tests remain historical pilot artifacts, not active dependencies. No connector deployment is implied by this local workflow. The live skill uses guarded MCP tools for imports/membership; the collector itself never writes to ReadCube.

## Scite seeds

Prefer the available Scite MCP tools when their results are sufficient, following [service-connections.md](service-connections.md). Do not invoke the local collector to repeat adequate MCP results. For incoming one-hop citations through the local collector, use `node scripts/scite-discovery.mjs SEEDS_JSON NEW_OUTPUT_JSON MAX_EDGES_PER_SEED RUN_END_YYYY-MM-DD mcp-only`; this mode makes no direct API calls. Only when a needed recommendation capability is unavailable through MCP, use `node scripts/scite-discovery.mjs SEEDS_JSON NEW_OUTPUT_JSON MAX_EDGES_PER_SEED RUN_END_YYYY-MM-DD api-recommendations "SPECIFIC_CAPABILITY_OR_INFORMATION_GAP"`. The explicit run end and central months derive the same screening window used by Dimensions and the coordinator. The API-only mode requires that reason, records it in each source receipt, and does not repeat citation-graph calls. Transport mode has no default; invocations lacking run end are rejected.

Seeds are explicit objects with `doi`, `title`, and `topic`, selected for relevance from verified current interest-list members. The script reads the central credential reference, removes seed-self results, and retains seed provenance and incomplete graph coverage. It never writes to ReadCube or scite collections. Run `node --test scripts/scite-discovery.test.mjs` from this skill directory after edits.

Merge its `candidates` with the Dimensions candidate file while preserving every observation. Scite dates may be year-only placeholders; the collector deliberately leaves the exact date unverified. Obtain official first-posted dates for the shortlist, including related preprints of journal papers. Incoming graphs are bounded and can favor provider ordering, not recency. Do not describe these samples as a complete set of new citing papers. Authentication/permission/rate-limit errors stop collection without retry. Source errors are retained rather than represented as empty results.
