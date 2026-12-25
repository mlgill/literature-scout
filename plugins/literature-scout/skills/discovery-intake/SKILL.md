---
name: discovery-intake
description: Find and screen papers from seed papers, public topic searches, Semantic Scholar recommendations, ResearchRabbit exports or configured batches. Check duplicates, review Zotero filing and scientific topic tags, or plan intake. Follow the user’s filing preference after screening.
---

# Research discovery and intake

A shortlist or screening-only request ends after screening. Never schedule a run as part of discovery.

For seed papers, Semantic Scholar recommendations, ResearchRabbit exports, configured discovery sources or mixed-source screening, use [choose discovery sources](references/multi-discovery.md). Use only the requested sources, independently of the library. Never enable a provider from a library preference or use a recommendation as save authorization.

For a supplied candidate or existing report and an explicitly selected Zotero destination, follow [reviewed filing](references/zotero-filing.md) for classification, duplicate checks, import, repair, tagging and collection membership. Keep the source independent of the chosen library.

For a research topic without seed papers, or an explicit request to search public sources independently, follow [public-topic discovery](references/public-discovery.md). This separate route uses the full plugin or checkout. Never silently substitute it for vendor search or recommendations.

For local DOI or URL matching against a supplied discovery report or an explicitly requested Zotero proposal use [local Zotero review](references/zotero-review.md) and its evidence rules only. Keep the optional integration's execution steps separate. Never use a proposal as permission to save.

## After screening

An explicit instruction for this run takes priority. Otherwise run `node scripts/workflow-request.mjs after-screening` from this skill directory to read the [settings file](references/installation.md#settings-file). For `{"action":"screen"}`, show the shortlist and offer to file selected papers. For `{"action":"file"}`, file the relevant papers through the returned `provider` with the returned `tag`. A ranked list alone is not a relevance decision. Check duplicates and versions first. If the settings are invalid, report the problem and keep the shortlist.

For Zotero, use [reviewed filing](references/zotero-filing.md) with each vetted candidate. Use the optional route below only if selected. Follow the destination's normal approval process and report what was actually saved.

## Optional ReadCube integration

Use this route only when the request or filing preference selects ReadCube and this agent already has the `readcube` plugin and its `readcube:readcube-research-workflows` skill. If either is missing, stop and say so without substituting another provider. Use `readcube:readcube-research-workflows` for all library reads and guarded writes, checking live status first. Follow [coordinated intake](references/coordinated-intake.md) for every run, including policy, destination, screening, guarded saves, receipts and post-save enrichment. For custom topic/count requests, one-off additions or incremental cleanup, also read [composable workflows](references/composable-workflows.md). Consult [local collector](references/local-collector.md) for offline batches, ranking, Scite seeds or managed seed lists, [download routing](references/download-routing.md) before main-PDF retrieval, and [service connections](references/service-connections.md) for Article Galaxy and Scite access checks.
