# Composable requests

Keep four independent concepts separate: request-local discovery topic/count/date window; durable preferences and feedback; the library's maintained topic vocabulary; and guarded record/document operations. A one-off topic or saved paper does not subscribe the user to future searches. Reading preferences can inform relevance and ordering when requested, but cannot exclude the explicitly requested topic merely because it is new. No scheduling configuration is needed or created.

## One-off discovery and additions

The authoritative machine settings file holds `composition`: configured collector topics and page budgets, `desired_count` (explicit null means no target), processing switches, metadata fields/source order, destination, preference reuse, and maintenance batch/freshness budgets. `topic_vocabulary_path` selects the one shared definition file, relative to the discovery skill root or an explicit absolute path. No scheduling fields exist. Missing required settings fail validation, rather than acquiring hidden defaults.

Resolve a request without touching those settings:

```text
node scripts/workflow-request.mjs REQUEST_JSON RUN_END_YYYY-MM-DD NEW_RESOLVED_JSON
```

Use the same original request as the `request` field in the intake coordinator's prepare input; its plan records the resolved values and provenance and rejects later policy/taxonomy drift. A one-off example is:

```json
{"kind":"discovery","topics":[{"topic":"NMR diffusion","query":"NMR AND diffusion","list":null,"seed_tag":null}],"desired_count":3,"window":{"start":"2010-01-01","end":"2026-10-05"}}
```

The topic replaces the configured topic queries for this request only. Every request topic carries both `list` and `seed_tag` (either may be `null`); here `list` is the list the collector uses for this request, and `seed_tag` records the tag a managed seed list was synced from. The collector accepts `ITEM_REF VAULT_REF LIBRARY_ID --request REQUEST_JSON RUN_END NEW_OUTPUT_DIRECTORY`; collection budgets and the desired selection count are separate. If the reviewed pool cannot meet the count, report the shortfall or ask to broaden scope; never silently add marginal papers or claim exhaustive coverage. Selection summaries are not saved-paper counts. Profile feedback can inform a one-off search without changing the profile. Profile edits remain separate, explicit user-directed operations.

Use `kind: "addition"` for supplied papers. `metadata_fields` can select `authors`, `title`, `journal`, `year`, `abstract`, `doi`, and `url`; the optional URL is the public paper link or a resolver URL derived from an already verified same-version DOI, never a signed attachment URL. Processing overrides supply all of `metadata`, `main_pdf`, `ocr` (`if_needed` or `skip`), `topic_tags`, and `supplements`; omitted overrides inherit explicit central settings. A skipped PDF is “not requested,” not a failed or pending download. Routine processing excludes supplements.

For supplied papers, skip discovery and recurring-topic/date eligibility gates. Resolve exact identity and duplicates, then compose save, main-PDF acquisition, conditional OCR, metadata verification/repair and topic review as requested. Source routing and paid-acquisition safeguards still apply. A local download alone is not an attachment. Preserve existing reading state, unrelated tags, notes and memberships; new suggestions remain unread. The intake coordinator retains `reading-list` as its receipt invariant and accepts an optional ordinary-list destination through `composition.destination`; use generic guarded MCP save for a non-intake destination rather than rewriting intake semantics. Maintenance does not re-add the intake marker.

For every topic-review use case, load the configured vocabulary afresh using `scripts/topic-vocabulary.mjs`, revalidate live tags, and read [topic-tagging.md](topic-tagging.md). New approved definitions are maintained once and become available to every use case. Unknown live tags require clarified meaning; missing or retired tags are not recreated. Taxonomy maintenance and interest-profile maintenance are separate decisions.

## Incremental library enrichment

Use `scripts/library-enrichment.mjs` for a scoped plan, not as a live executor. Inspect its current input contract. Select an explicit library and exact record IDs or a freshly resolved list/query scope, with a requested batch size. Capture current snapshots before planning and preserve per-record checkpoints so later runs can continue without blindly repeating uncertain writes. A small batch does not authorize eventual whole-library cleanup or a recurring job.

Its CLI takes one explicit input JSON and prints the plan. Supply settings, a `kind: "maintenance"` request, the discovery skill root, fresh live tag inventory, current record snapshot, checkpoint/text-evidence arrays, and current time. Request scopes are `{ "kind": "records", "recordIds": [...] }` or `{ "kind": "list", "listId": "..." }`; ordinary-list selection requires verified current list metadata. Resolve smart lists/queries through their saved definitions to exact record IDs, never ordinary `list_ids`. Use `batch_size` to override the central batch size for this run. Keep snapshots, receipt references and checkpoints private; unknown writes cannot be erased to enable a retry.

Verify bibliographic identity and existing values as well as missing fields; correct demonstrated errors only within the requested scope and guarded metadata preview. Cleanup includes refreshing populated fields proven outdated by a verified newer revision of the same work; follow the metadata-repair skill's newer-revision evidence and preservation rules rather than merely flagging stale metadata. Acquire an absent main PDF where permitted, inspect text per page, and OCR only when needed. For existing attachments, download/inspect without opening the reader or altering read state. OCR of a local copy is independent of replacing a live attachment: replacement requires the exact preview and separate authorization because annotations and primary-file roles can be affected. Keep healthy native text unchanged. Supplements are not a substitute or a routine cleanup stage.

Use the same metadata-repair, acquisition, OCR and additive topic primitives as one-off saves. Stop an individual record on unknown write outcome, preserve its receipt, and reconcile exact state before retry. Do not delete/merge papers or remove tags/markers under a generic cleanup request. Report verified, no-op, pending access/evidence, needs approval and unknown outcome separately; do not describe a planner or synthetic test as a completed library mutation.
