---
name: readcube-discovery-intake
description: Discover and screen recent research with Dimensions, ReadCube and Scite, using explicit interest feedback and durable intake history. Save relevant papers when requested; no scheduling or automatic filing.
---

# Research discovery and intake

Use the installed `readcube:readcube-research-workflows` skill for all library reads and guarded writes. Check live status first. A request to build or run this workflow does not authorize scheduling. Review-only requests do not authorize imports.

## Acquisition policy

Before obtaining main papers or supplements, read [download-routing.md](references/download-routing.md). Downloads are independent of ReadCube records: identify by DOI or verified title, use isolated non-overwriting paths, and learn source-specific methods from verified download history. Prefer direct retrieval, headless Playwright, then visible Playwright. The owner permits desktop control for authorized paper downloads when needed, but wants it minimized and used last.

Read `workflow-settings.json` installed beside this skill at the start of every run. Its authoritative non-secret source for example-mac is `plugins/readcube/config/example-mac/workflow.json` in the agent-plugins checkout. It includes the actual policy and credential references, never secret values. When running from the source checkout, set `READCUBE_WORKFLOW_SETTINGS` to the chosen configuration's absolute path. An explicit environment path takes precedence; an absent or invalid file fails, and the example is never loaded automatically. See [installation.md](references/installation.md) for reproducible setup, drift checks and tests. These are the central, explicit parameters; missing or invalid policy fields block paid acquisition rather than implying defaults. `allow_paid_acquisition: false` means never order articles, rentals, document delivery, or AI/TDM rights, including zero-price orders or credit redemption. Continue bibliographic intake and lawful open-access/already-entitled retrieval; record unavailable PDFs as pending, not failed discovery. Never infer purchase approval from a request to populate intake or attach PDFs.

Changing the flag requires the owner's explicit request. Even when enabled, `require_purchase_confirmation: true` requires approval of the exact paper/version, price, currency, fees, and license before dispatch. Check existing ownership and order history first; never retry an order with an unknown outcome. A reading license does not establish AI/TDM rights. Read [service-connections.md](references/service-connections.md) for Article Galaxy setup and the separate scite access checks.

## Destination and interests

Revalidate these identities against live libraries and lists before writes:

- Personal My Papers library: `00000000-0000-4000-8000-000000000001` (its provider name can be null).
- Processing destination: `_Intake Reading List`, `00000000-0000-4000-8000-000000000002`.
- Interest seeds must come from current verified lists, tags, or explicitly selected papers. The former ordinary Scientific Agents and Retrosynthesis seed lists were retired; never reuse their historical IDs as live recommendation destinations. Consult current smart-list/tag organization and the private interest profile. Preserve other topics when the user expands scope.
- `_Recently Read` is an existing smart list, not an intake destination. Reading activity indicates possible interest, not liking or completion. Do not invent activity data if the connector cannot retrieve it.

The owner accepted the 47 papers in `_Intake Reading List` on 2026-10-04 as the first-round starting set, including all 202 existing tag assignments. The private `workflow_state.accepted_baseline` path identifies its verified snapshot. Preserve this baseline when reproducing the setup; it is not disposable sample data. More papers can be considered on a later requested run. Batch acceptance does not mark individual papers liked/read or authorize replacing the list. The baseline includes metadata, tags, membership and attachment descriptors, not attachment bytes or annotation bodies. Restore metadata only through fresh duplicate checks and guarded previews, never a blind reimport.

The single recency setting is `discovery.lookback_months` in [workflow-settings.json](workflow-settings.json), currently 24 months (two years). Derive the exact inclusive first-publication/first-posted window from the run date with `node scripts/discovery-window.mjs YYYY-MM-DD`; do not invent a separate cutoff. ReadCube recommendations use the native last-year option for configured windows of 12 months or less, and Published anytime for longer windows; then screen against the exact configured month window. Dimensions topic queries use that exact window directly; Scite candidates use the same final gate. Missing or invalid recency configuration blocks collection/planning, with no default. A revision does not reset age. Unknown dates require source verification before selection. Do not infer dates from DOI strings.

## Discover and screen

For every run, read [coordinated-intake.md](references/coordinated-intake.md). It connects the private interest profile, immutable run history, candidate preparation, reviewed save plan and guarded MCP execution. Use the coordinator rather than reconstructing duplicate/history handling ad hoc. Its term matches are explanations for screening, not an automatic relevance classifier.

Honor the explicit storage backend in settings. PocketBase mode uses the restricted Agents-vault workflow login and version-bound snapshots/checkpoints; the preserved source files are not a writable mirror or failure fallback. Keep returned storage bindings through planning and checkpoints. Do not modify canonical history or derived preference rows directly in the admin UI; use the validated workflow routes and user-directed profile updates.

Dimensions topic searches and ReadCube list-based recommendations are the core sources. They include arXiv, bioRxiv and ChemRxiv; separate feed collectors are not part of the active workflow. Scite is optional for recommendations and new papers citing relevant seeds, not a required second topic-search system. Prefer Scite MCP whenever its tools supply sufficient information for the discovery decision: MCP and direct API allowances are separate. Direct API calls are a fallback for a specific capability or information gap, not a duplicate check of adequate MCP results. Do not impose an invented hard cap or sacrifice necessary evidence merely to stay within the included allowance. Record the reason when using the API fallback. For direct recommendation requests use the explicit `scite_recommendations` credential reference in workflow-settings.json, the item labeled Recommend; do not substitute another capability-specific key. Consult references/service-connections.md for current verification. Authentication or permission failures are not zero recommendations; stop rather than loop retries. Exclude the seed itself and check related preprint/published versions before selecting returned recommendations.

Read [local-collector.md](references/local-collector.md) when collecting or ranking candidates. The direct Dimensions collector is local experimental code, not an installed MCP capability. Use its credential helper, never browser-cookie extraction. Keep secrets in memory.

Search by topic, not repository name alone. ChemRxiv source/journal metadata can be absent even with a valid ChemRxiv DOI. Preserve observed journal separately from a repository inferred from identifiers. The ReadCube search gateway accepts `journal:`; Dimensions' own `source_title:` syntax returned zero in testing and must not be assumed equivalent. Exact DOI free-text searches also returned zero for papers found by title.

Collect source, query/list, title, abstract, identifiers, exact date evidence, version and relevance reason. Bounded samples are not complete coverage. Lexical ranking is only a screening aid: it overranked generic biology and a book chapter in the pilot. Read abstracts, assess relevance to the interest lists, retain topic diversity, and state preprint/validation limitations. Do not use a quota or silently impose the unaccepted five-paper limit.

Before selecting, scan the complete current personal library. Match normalized DOI, arXiv ID, normalized titles and likely preprint/published counterparts. Keep related versions distinct; flag ambiguous matches rather than importing them. Shared libraries are outside the duplicate-check scope unless requested. Consult prior run receipts: do not re-add a previously processed paper to intake just because the owner removed its intake membership.

## Populate on a requested intake run

The owner explicitly authorized importing relevant open-access papers during requested discovery/intake runs, including quality-check trials, and attaching their available PDFs and supplements. Read the central `intake` settings. Show selected titles and reasons as a progress preview, then perform the guarded import/save without requiring another selection approval for qualifying open-access papers. This authority does not extend to review-only requests, purchases, schedules, broad library edits, or unrelated topics. Non-open-access papers may enter intake bibliographically with PDF pending; do not place any Article Galaxy order, spend credits, or buy access without explicit article-specific approval. Relevance, verified identity/date, and duplicate checks still apply; open access alone is not a reason to import.

Use guarded DOI import previews and confirmations, then additive `add-list-items` previews/confirmations for the exact intake list. Reuse a verified existing record only when the requested batch calls for it; do not pull arbitrary older library papers back into intake. Preserve all other memberships, ratings, tags, notes and reading state. Never mark new suggestions read.

Prefer one-paper import plans: live multi-paper imports can stop after a successful create with `library_changed_during_scan`. Preserve every receipt. Fresh previews may be made for explicitly `not_attempted` records after stable reads; never repeat a create with an unknown outcome. Allow one fresh retry for a read-only unstable scan after other work; if still unstable, report the remaining papers without writes.

Verify every record's title/identifier and intake membership using `get_paper`, not shallow list `item_ids`. Clearly distinguish bibliographic intake entries from attached PDFs. DOI imports do not download PDFs. If full documents are requested, use the acquisition/attachment workflow and verify bytes and attachment identity separately.

Save a private, new run receipt containing selection provenance, import/organization results, exact record IDs, verification and unresolved work. Put it under the invoking task's output directory, not a public repository. Do not overwrite prior receipts. Report added, skipped and blocked counts with the intake list name.

Later filing is a separate user-directed action: add to appropriate existing topic lists and remove from intake only when requested. Removing intake membership never means deleting the paper. No schedules, recurring jobs, autonomous filing or deletions are created by this workflow.
