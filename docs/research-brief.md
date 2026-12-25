# Research evidence briefs

The discoverable [research brief skill](../plugins/literature-scout/skills/research-brief/SKILL.md) creates a portable, printable evidence brief from an explicit existing-library selection, newly discovered literature, or both. For Zotero or ReadCube snapshots, see [library providers](providers.md). For ReadCube, the skill reuses current guarded reading, acquisition and organization workflows. It adds no service client, scheduler, account or purchase endpoint.

The resolved JSON contract and copyable offline commands live in the installed skill's [contract and CLI guide](../plugins/literature-scout/skills/research-brief/references/contract-and-cli.md). The [source workflow](../plugins/literature-scout/skills/research-brief/references/source-workflow.md) maps exact records, ordinary lists, smart lists and all/any tag filters to the existing APIs. The [evidence guide](../plugins/literature-scout/skills/research-brief/references/evidence-and-synthesis.md) describes source/version checks, broader claims, concrete examples, paper-specific findings and limitations, contradictory evidence and bounded coverage.

The local helper only validates and renders supplied JSON. Natural-language intent resolution, source selection, evidence gathering and scientific judgment remain agent work. A valid schema or successful HTML/print render does not verify source authenticity or factual support. New-paper imports, PDF attachments, tags, destination and reading-list behavior are independent explicit choices. Orders additionally need actual bounded human authorization and current provider/policy support; already granted authorization is reused without redundant confirmation.

To render the bundled synthetic example from the repository root:

```sh
cd plugins/literature-scout/skills/research-brief
node scripts/brief.mjs validate-request --request assets/example-request.json
node scripts/brief.mjs validate-evidence --request assets/example-request.json --evidence assets/example-evidence.json
node scripts/brief.mjs render --request assets/example-request.json --evidence assets/example-evidence.json --out /tmp/scout-brief-example
```

Choose a new output directory on each run. Inspect the generated HTML in screen and print views, and retain the generated JSON and plain text. The example contains synthetic content only and causes no live library or purchase activity.

Run the package's brief validator/renderer tests with `npm test` from the repository root. The [behavioral cases](../plugins/literature-scout/skills/research-brief/references/behavioral-cases.md) provide additional agent evaluation scenarios for selection, duplicate handling, authorization, uncertain outcomes and evidence interpretation. They are test specifications, not a claim that a live service or independent agent evaluation passed. Keep all real snapshots, receipts and research artifacts private and outside commits.

Figure extraction is optional and independently reusable; see the local figure helper's reference, `references/figure-extraction.md` in the `readcube:readcube-research-workflows` skill of the `readcube` plugin (`readcube-mcp` repository), for its exact CLI and coordinate/provenance contract. The brief renderer requires no PDF toolchain for a text-only artifact.
