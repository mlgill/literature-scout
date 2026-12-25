---
name: discovery-intake
description: Screen papers from public searches, Semantic Scholar recommendations, ResearchRabbit exports or configured batches. Check duplicates, review Zotero filing and scientific topic tags, or plan intake. Stop after screening unless filing is requested. No scheduling or automatic saves.
---

# Research discovery and intake

A request to build or run any workflow here does not authorize scheduling. Review-only requests do not authorize imports.

For configured discovery sources, Semantic Scholar recommendations, ResearchRabbit exports or mixed-source screening, use [choose discovery sources](references/multi-discovery.md). Use only the requested sources, independently of the library. Never enable a provider from a library preference or use a recommendation as save authorization. The agent handles preview and handoff. Stop after screening unless intake is explicitly requested.

For a supplied candidate or existing report and an explicitly selected Zotero destination, follow [reviewed filing](references/zotero-filing.md) for classification, duplicate checks, import, repair, tagging and collection membership. Keep the source independent of the chosen library. Stop after planning unless a save was requested and the owner is present. Skip the optional integration below for this route.

For an explicit request to search public sources independently, follow [public-topic discovery](references/public-discovery.md) and stop after the private screening report. This separate route uses the full plugin or checkout. Never silently substitute it for vendor search or recommendations.

For local DOI or URL matching against a supplied discovery report or an explicitly requested Zotero proposal use [local Zotero review](references/zotero-review.md) and its evidence rules only. Keep the optional integration's execution steps separate. Never use a proposal as permission to save.

Zotero filing and the optional integration below share one private settings file. Follow the [settings-file rule](references/installation.md#settings-file) for the path override, adjacent-file fallback and strict validation.

## Optional ReadCube integration

Use this route only when the request selects ReadCube and this agent already has the `readcube` plugin and its `readcube:readcube-research-workflows` skill. If either is missing, stop and say so without substituting another provider. Use `readcube:readcube-research-workflows` for all library reads and guarded writes, checking live status first. Follow [coordinated intake](references/coordinated-intake.md) for every run, including policy, destination, screening, guarded saves, receipts and post-save enrichment. For custom topic/count requests, one-off additions or incremental cleanup, also read [composable workflows](references/composable-workflows.md). Consult [local collector](references/local-collector.md) for offline batches, ranking, Scite seeds or managed seed lists, [download routing](references/download-routing.md) before main-PDF retrieval, and [service connections](references/service-connections.md) for Article Galaxy and Scite access checks.
