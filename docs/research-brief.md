# Research evidence briefs

Use the [research brief skill](../plugins/literature-scout/skills/research-brief/SKILL.md) to make a printable brief from papers you select. Start with [Zotero papers or a collection](../plugins/literature-scout/skills/research-brief/references/provider-snapshot.md#direct-zotero-brief), or use a [library snapshot](providers.md).

The skill's [contract and CLI guide](../plugins/literature-scout/skills/research-brief/references/contract-and-cli.md) documents the JSON schema and offline commands. Its [source workflow](../plugins/literature-scout/skills/research-brief/references/source-workflow.md) maps records, ordinary lists, smart lists and all/any tag filters to provider APIs, and the [evidence guide](../plugins/literature-scout/skills/research-brief/references/evidence-and-synthesis.md) covers version checks, broader claims, concrete examples, paper-specific findings and limitations, conflicting evidence and bounded coverage.

The offline example commands below only validate and render supplied JSON. Your agent handles interpreting the request, selecting sources, gathering evidence and making scientific judgments. Passing schema validation or rendering HTML does not verify source authenticity or factual support.

To render the bundled synthetic example from the repository root:

```sh
cd plugins/literature-scout/skills/research-brief
node scripts/brief.mjs validate-request --request assets/example-request.json
node scripts/brief.mjs validate-evidence --request assets/example-request.json --evidence assets/example-evidence.json
node scripts/brief.mjs render --request assets/example-request.json --evidence assets/example-evidence.json --out /tmp/scout-brief-example
```

Choose a new output directory for each run. Inspect the generated HTML in screen and print views, and keep the JSON and plain-text outputs alongside it. The example uses synthetic content only and makes no live library calls or purchases.

Run `npm test` from the repository root to check the brief validator and renderer. The [behavioral cases](../plugins/literature-scout/skills/research-brief/references/behavioral-cases.md) provide evaluation scenarios for selection, duplicate handling, authorization, uncertain outcomes and evidence interpretation. They are test specifications, not a claim that a live service or independent agent evaluation passed. Keep all real snapshots, receipts and research artifacts private and outside commits.

Text-only briefs need no PDF toolchain. Figure extraction is optional and separate: see `references/figure-extraction.md` in the `readcube:readcube-research-workflows` skill of the `readcube` plugin (`readcube-mcp` repository) for its CLI and coordinate/provenance contract.
