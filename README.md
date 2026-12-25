# Literature Scout

Start with a paper you found useful or a topic you want to explore. Scout gathers candidate papers, screens them for relevance, checks Zotero for duplicates and saves the ones you choose.

<img src="docs/assets/mascot.png" alt="A fox examining a paper with a magnifying glass" width="180">

## Try it in your agent

Ask something like:

> Find papers related to these two DOIs, screen for relevance to battery degradation, and show me a shortlist.

Scout stops after screening so you choose what to keep.

## How it works

Scout finds candidates in two ways:

- **From papers you know:** Use [seed papers or a ResearchRabbit export](plugins/literature-scout/skills/discovery-intake/references/multi-discovery.md). Scout sends the seed identifiers you approve to Semantic Scholar for recommendations, groups matching results while noting where each came from, and flags conflicting versions.
- **From a research topic:** Run a [public topic search](plugins/literature-scout/skills/discovery-intake/references/public-discovery.md) across Crossref, OpenAlex and arXiv after previewing the query.

When you choose papers to keep, Scout checks your Zotero library by title, DOI or URL for possible duplicates, then [saves each record to Zotero](plugins/literature-scout/skills/discovery-intake/references/zotero-filing.md) one at a time. Adding a paper to an existing collection or applying topic tags from your vocabulary is optional. Zotero filing adds metadata without downloading PDFs and requires macOS approval for each save or edit. The full save, tagging and collection workflow has so far been tested only with synthetic data.

## Setup

Install the full plugin for Claude Code, Codex or Antigravity with the [install guide](docs/install.md). Discovery runs on macOS and Linux with Node.js 22.18+ (24.2+ on Node 24), plus Python 3.11+ and `uv` for public topic searches. [Saving to Zotero](plugins/literature-scout/skills/discovery-intake/references/zotero-filing.md) requires macOS and local [Zotero MCP](https://github.com/mlgill/zotero-mcp) with writes enabled. To contribute, see the [contributing guide](CONTRIBUTING.md).

<a name="try-a-brief"></a>
You can also summarize the papers you gather in an optional [research brief](docs/research-brief.md).

## License

This repository, plugin and standalone skill are private.

Literature Scout's own code, documentation and artwork (`docs/assets/mascot.png`) are source-available under [CC BY-NC-SA 4.0](LICENSE). Sharing requires attribution, noncommercial use and share-alike for adaptations.

This license and the plugin license fields cover only that original material; they do not cover third-party material (which keeps its own terms), papers or library content, or trademarks. See [third-party notices](THIRD_PARTY.md) and the [changelog](CHANGELOG.md). This independent project has no vendor affiliation.
