# Literature Scout

Turn a reading list into a brief you can check. Scout tracks which papers you selected, which ones were actually inspected and which evidence supports each claim.

<img src="docs/assets/mascot.png" alt="A fox examining a paper with a magnifying glass" width="180">

[Local Demo](#local-demo) · [Use your library](docs/providers.md) · [Contribute](CONTRIBUTING.md)

<a name="try-a-brief"></a>

## Local Demo

Use **Node.js 22.18 or later** from the checkout root on macOS or Linux. The example runs locally with synthetic data — no library, accounts, `npm install` or paid services needed.

```sh
cd plugins/literature-scout/skills/research-brief
node scripts/brief.mjs validate-request --request assets/example-request.json
node scripts/brief.mjs validate-evidence --request assets/example-request.json --evidence assets/example-evidence.json
node scripts/brief.mjs render --request assets/example-request.json --evidence assets/example-evidence.json --out brief-example
```

Open `brief-example/brief.html`, follow a finding back to its source evidence, and compare `brief.txt`, `brief.json` and `manifest.json`. The renderer refuses to overwrite an existing output directory, so remove `brief-example/` before running the example again. Write briefs of your own papers outside the checkout. The renderer checks references and formats supplied evidence. It does not read papers or verify scientific claims on its own.

## Install

The offline example runs directly from the checkout. To use Scout in Claude Code, Codex or Antigravity, install the complete `plugins/literature-scout` directory. See the [installation and upgrade notes](docs/install.md).

- [`discovery-intake`](plugins/literature-scout/skills/discovery-intake/SKILL.md) screens candidates and records decisions.
- [`metadata-repair`](plugins/literature-scout/skills/metadata-repair/SKILL.md) compares evidence and preserves unresolved conflicts.
- [`research-brief`](plugins/literature-scout/skills/research-brief/SKILL.md) checks coverage and renders the result. See the [brief guide](docs/research-brief.md).

## Choose a starting point

Select the library and records explicitly. Existing workflows keep their current settings.

| I have… | Start here | Where to stop |
| --- | --- | --- |
| Zotero papers, filters or a collection | [Read pages directly](plugins/literature-scout/skills/research-brief/references/provider-snapshot.md#direct-zotero-brief) | Check page excerpts, attachment versions and reader notes separately. |
| Paper keys or a collection | [Capture a Zotero snapshot](docs/providers.md) | Confirm the exact membership. A selection cannot establish absence from the library. |
| Specific PDFs to cite by page | [Local evidence manifest](plugins/literature-scout/skills/research-brief/references/pdf-manifest.md) | Mark missing versions and uninspected pages. The files stay on your machine. |
| One or more discovery sources | [Choose discovery sources](plugins/literature-scout/skills/discovery-intake/references/multi-discovery.md) | Use approved seeds for Semantic Scholar or supply an export such as a ResearchRabbit file. Choose a library separately. |
| A public topic | [Public topic search](plugins/literature-scout/skills/discovery-intake/references/public-discovery.md) | Preview the outgoing query and approve it once. Local seed titles stay on your machine, with no scheduling or automatic retries. |
| A vetted paper for Zotero | [Review scientific tags and filing](plugins/literature-scout/skills/discovery-intake/references/zotero-filing.md) | Preview first. Each save or edit requires separate native approval. |
| A proposed Zotero change | [Offline verification](plugins/literature-scout/skills/discovery-intake/references/zotero-review.md) | Review the exact change. The host applies it only after native approval and verifies the provider journal. |

## Operating systems

Scout supports macOS and Linux for offline workflows, public discovery and local Zotero reads and briefs (Windows is not supported). Direct Zotero reads, snapshots and filing `choices` work on macOS or Linux via a local [Zotero MCP](https://github.com/mlgill/zotero-mcp) setup. Reviewed Zotero filing (`plan`/`file` via Zotero MCP `--agent-writes`) requires macOS native approval. Credential helpers, OCR and optional service scripts also require macOS. See [platform requirements](docs/install.md#operating-systems). Public discovery scripts require Python 3.11+ and `uv`.

## Current limits

Public search supports Crossref, OpenAlex and arXiv. Unsupported sources report their status. Semantic Scholar recommendations require separately approved seeds. Library-provider recommendations and AI features remain disabled. A Zotero brief can include up to 50 papers, matching Zotero MCP's snapshot limit. Scout's combined filing command has only been exercised with synthetic data.

## License

This repository, plugin and standalone skill are private.

Literature Scout's own code, documentation and artwork (`docs/assets/mascot.png`) are source-available under [CC BY-NC-SA 4.0](LICENSE). Sharing requires attribution, noncommercial use and share-alike for adaptations.

This license and the plugin license fields cover only that original material; they do not cover third-party material (which keeps its own terms), papers or library content, or trademarks. See [third-party notices](THIRD_PARTY.md) and the [changelog](CHANGELOG.md). This independent project has no vendor affiliation.
