# Literature Scout

Start with a paper you found useful or a topic you want to explore. Scout gathers candidate papers, screens them for relevance, checks Zotero for duplicates and saves the ones you choose.

<img src="docs/assets/mascot.png" alt="A fox examining a paper with a magnifying glass" width="180">

## Try it in your agent

After [installing the plugin](docs/install.md), ask something like:

> Find papers published in 2025 related to these two DOIs, screen for relevance to battery degradation, and show me a shortlist.

Scout stops at the shortlist by default. Ask it to save the papers you choose, or set a [filing preference](plugins/literature-scout/skills/discovery-intake/references/zotero-filing.md#before-your-first-save) for future searches.

## How it works

Scout finds candidates in two ways:

- **From papers you know:** Use [seed papers or a ResearchRabbit export](plugins/literature-scout/skills/discovery-intake/references/multi-discovery.md). Scout reads ResearchRabbit exports locally and, separately, sends the seed identifiers you approve to Semantic Scholar for recommendations. It groups matching results, notes where each came from and flags conflicting versions.
- **From a research topic:** Run a [public topic search](plugins/literature-scout/skills/discovery-intake/references/public-discovery.md) across Crossref, OpenAlex and arXiv after previewing the query.

When you choose papers to keep, Scout checks your Zotero library by title, DOI or URL for possible duplicates, then [saves each record to Zotero](plugins/literature-scout/skills/discovery-intake/references/zotero-filing.md) one at a time. For each item, Scout proposes your chosen reading-list tag, topic tags only when the title or abstract supports them, and an existing collection only when you ask. Review each proposed change. Saving adds citation details without downloading PDFs. Automated discovery handoffs carry structured authors and journal names only when Crossref provides them (preprints have no journal field). For other sources or incomplete records, your agent can note omitted fields and propose a reviewed repair when you ask and verified metadata for that exact version is available.

<a name="try-a-brief"></a>
For an optional next step with your selected papers, see the [research brief guide](docs/research-brief.md).

## Setup

Install the full plugin for Claude Code, Codex or Antigravity with the [install guide](docs/install.md). Discovery uses Node.js 22.x (22.18+) or 24.2 or later. Public topic searches also use Python 3.11 or later. [Saving to Zotero](plugins/literature-scout/skills/discovery-intake/references/zotero-filing.md#before-your-first-save) uses a local [Zotero MCP](https://github.com/mlgill/zotero-mcp) connection with writes enabled.

## Limitations

Live Zotero access has been tested on macOS. The full save cycle and Linux checks use synthetic fixtures. Zotero MCP's current interactive review window uses macOS Swift/AppKit. Scout works with your personal library only.

## License

Literature Scout's own code, documentation and artwork (`docs/assets/mascot.png`) are source-available under [CC BY-NC-SA 4.0](LICENSE). Sharing requires attribution, noncommercial use and share-alike for adaptations.

This license and the plugin license fields cover only that original material; they do not cover third-party material (which keeps its own terms), papers or library content, or trademarks. See [third-party notices](THIRD_PARTY.md) and the [changelog](CHANGELOG.md). This independent project has no vendor affiliation.
