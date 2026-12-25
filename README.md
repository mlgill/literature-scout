# Literature Scout

Start with a paper you found useful or a topic you want to explore. Scout gathers candidate papers, screens them for relevance, checks Zotero for duplicates and saves the ones you choose.

<img src="docs/assets/mascot.png" alt="A fox examining a paper with a magnifying glass" width="180">

## Try it in your agent

After [installing the plugin](docs/install.md), ask something like:

> Find papers published in 2025 related to these two DOIs, screen for relevance to battery degradation, and show me a shortlist.

Scout stops after screening so you choose what to keep.

## How it works

Scout finds candidates in two ways:

- **From papers you know:** Use [seed papers or a ResearchRabbit export](plugins/literature-scout/skills/discovery-intake/references/multi-discovery.md). Scout reads ResearchRabbit exports locally and, separately, sends the seed identifiers you approve to Semantic Scholar for recommendations. It groups matching results, notes where each came from and flags conflicting versions.
- **From a research topic:** Run a [public topic search](plugins/literature-scout/skills/discovery-intake/references/public-discovery.md) across Crossref, OpenAlex and arXiv after previewing the query.

When you choose papers to keep, Scout checks your Zotero library by title, DOI or URL for possible duplicates, then [saves each record to Zotero](plugins/literature-scout/skills/discovery-intake/references/zotero-filing.md) one at a time. For each item, Scout proposes your existing `reading-list` tag, topic tags only when the title or abstract supports them, and an existing collection only when you ask. A Mac approval dialog confirms each save or edit. Saving adds citation details without downloading PDFs. So far, the full save, tagging and collection workflow has been tested only with synthetic data.

<a name="try-a-brief"></a>
For an optional next step with your selected papers, see the [research brief guide](docs/research-brief.md).

## Setup

Install the full plugin for Claude Code, Codex or Antigravity with the [install guide](docs/install.md). Discovery runs on macOS and Linux with Node.js 22.18+ (24.2+ on Node 24), plus Python 3.11+ and `uv` for public topic searches. [Saving to Zotero](plugins/literature-scout/skills/discovery-intake/references/zotero-filing.md#before-your-first-save) requires macOS, local [Zotero MCP](https://github.com/mlgill/zotero-mcp) with writes enabled, a local launcher, a settings file, the write journal and an existing `reading-list` tag. To contribute, see the [contributing guide](CONTRIBUTING.md).

## License

Literature Scout's own code, documentation and artwork (`docs/assets/mascot.png`) are source-available under [CC BY-NC-SA 4.0](LICENSE). Sharing requires attribution, noncommercial use and share-alike for adaptations.

This license and the plugin license fields cover only that original material; they do not cover third-party material (which keeps its own terms), papers or library content, or trademarks. See [third-party notices](THIRD_PARTY.md) and the [changelog](CHANGELOG.md). This independent project has no vendor affiliation.
