# Literature Scout

Turn a reading list into a brief you can check. Scout tracks which papers you selected, which ones were actually inspected and which evidence supports each claim.

![A fox with a book follows three steps — snapshot, check evidence, brief](docs/workflow.svg)

[Try a brief](#try-a-brief) · [Use your library](docs/providers.md) · [Contribute](CONTRIBUTING.md)

## Try a brief

Use **Node.js 22.18 or later** from the checkout root on macOS or Linux. The example runs locally with synthetic data — no library, accounts, `npm install` or paid services needed.

```sh
cd plugins/literature-scout/skills/research-brief
node scripts/brief.mjs validate-request --request assets/example-request.json
node scripts/brief.mjs validate-evidence --request assets/example-request.json --evidence assets/example-evidence.json
node scripts/brief.mjs render --request assets/example-request.json --evidence assets/example-evidence.json --out brief-example
```

Open `brief-example/brief.html`, follow a finding back to its source evidence, and compare `brief.txt`, `brief.json` and `manifest.json`. The renderer refuses to overwrite an existing output directory, so remove `brief-example/` before running the example again. Write briefs of your own papers outside the checkout. The renderer checks references and formats supplied evidence; it does not read papers or verify scientific claims on its own.

## Choose a starting point

Zotero is the default library for new workflows. Select the library and records explicitly; existing workflows keep their current settings.

| I have… | Start here | Where to stop |
| --- | --- | --- |
| Zotero papers, filters or a collection | [Read pages directly](plugins/literature-scout/skills/research-brief/references/provider-snapshot.md#direct-zotero-brief) | Check page excerpts, attachment versions and reader notes separately. |
| Paper keys or a collection | [Capture a Zotero snapshot](docs/providers.md) | Confirm the exact membership; a selection cannot establish absence from the library. |
| Specific PDFs to cite by page | [Local evidence manifest](plugins/literature-scout/skills/research-brief/references/pdf-manifest.md) | Mark missing versions and uninspected pages. The files stay on your machine. |
| One or more discovery sources | [Choose discovery sources](plugins/literature-scout/skills/discovery-intake/references/multi-discovery.md) | Use approved seeds for Semantic Scholar or supply an export such as a ResearchRabbit file. Choose a library separately. |
| A public topic | [Public topic search](plugins/literature-scout/skills/discovery-intake/references/public-discovery.md) | Preview the outgoing query and approve it once; local seed titles stay on your machine, with no scheduling or automatic retries. |
| A vetted paper for Zotero | [Review scientific tags and filing](plugins/literature-scout/skills/discovery-intake/references/zotero-filing.md) | Preview first. Each save or edit requires separate native approval. |
| A proposed Zotero change | [Offline verification](plugins/literature-scout/skills/discovery-intake/references/zotero-review.md) | Review the exact change. The host applies it only after native approval and verifies the provider journal. |

**Current limits.** Public search supports Crossref, OpenAlex and arXiv; unsupported sources report their status. Semantic Scholar recommendations require separately approved seeds. Library-provider recommendations and AI features remain disabled. Direct Zotero reads, snapshots and filing `choices` work on macOS or Linux via a local [Zotero MCP](https://github.com/mlgill/zotero-mcp) setup (up to 50 papers per brief, matching Zotero MCP's snapshot limit); reviewed Zotero filing (`plan`/`file` via `--agent-writes`) requires macOS native approval. Scout’s combined filing command has only been exercised with synthetic data.

## Install

The offline example runs directly from the checkout. To use Scout in Claude Code, Codex or Antigravity, install the complete `plugins/literature-scout` directory; see the [installation and upgrade notes](docs/install.md).

- [`discovery-intake`](plugins/literature-scout/skills/discovery-intake/SKILL.md) screens candidates and records decisions.
- [`metadata-repair`](plugins/literature-scout/skills/metadata-repair/SKILL.md) compares evidence and preserves unresolved conflicts.
- [`research-brief`](plugins/literature-scout/skills/research-brief/SKILL.md) checks coverage and renders the result. See the [brief guide](docs/research-brief.md).

## Operating systems

Scout supports macOS and Linux for offline workflows, public discovery and local Zotero reads/briefs (Windows is not supported). Reviewed Zotero filing (`plan`/`file` via Zotero MCP `--agent-writes`), credential helpers, OCR and optional service scripts require macOS; see [platform requirements](docs/install.md#operating-systems). Public discovery scripts require Python 3.11+ and `uv`.

## License

**Distribution on hold.** Keep this checkout, plugin and standalone skill private pending the provenance and privacy review described in [third-party notices](THIRD_PARTY.md).

Literature Scout's own code and documentation are source-available under [CC BY-NC-SA 4.0](LICENSE). Sharing requires attribution, noncommercial use and share-alike for adaptations. This license and the plugin license fields cover only that original material; they do not cover third-party material (which keeps its own terms), papers or library content, trademarks, or the material under the distribution hold. See [third-party notices](THIRD_PARTY.md) and the [changelog](CHANGELOG.md). This independent project has no vendor affiliation.
