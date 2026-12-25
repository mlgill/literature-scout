# Contract and local CLI

The skill's `scripts/brief.mjs` is a local Node CLI. It accepts already resolved JSON and performs no network, authentication, dependency installation, library writes or purchases. The agent resolves natural-language intent, gathers evidence through the existing guarded workflows, and writes the JSON. The script never silently supplies missing choices, dates, IDs or claims.

The canonical executable examples are [example-request.json](../assets/example-request.json) and [example-evidence.json](../assets/example-evidence.json). They are synthetic demonstrations, not a real reading list or scientific source. Consult the helper's validation error when the input differs from its implemented contract; do not invent extra keys or tool parameters.

## Resolved request

For provider-bound existing-source requests, add the required providerScope and use the [snapshot workflow](provider-snapshot.md) with the same handoff for validation and rendering. Other requests retain the original contract below.

Every top-level key and every key inside the selected object shape is required. Use null for an explicitly unused nullable choice and an empty array for an explicitly empty collection. Do not omit a field to ask the renderer to choose it.

| Field | Explicit representation |
| --- | --- |
| `schemaVersion`, `id`, `question` | `1`, a stable run-local ID, and the research question. |
| `libraryId` | Intended current library ID; null only for discovery-only reading with no library mutations/comparison scope. |
| `scope` | `{ "include": [], "exclude": [], "dateFrom": null, "dateTo": null }`, replacing values with the resolved scope and ISO date bounds. Null means no date restriction, not “recent.” |
| `sourceMode` | `"existing"`, `"new"` or `"both"`. New-only requires selection none; existing/both require an explicit selection. |
| `selection` | One of the exact shapes below. |
| `tagsToAdd` | Explicit additive tags, or `[]`; independent of tags used to filter sources. |
| `destinationList` | `{ "id": "verified-ordinary-list-id" }` or null. A requested new list name is first resolved through the existing guarded list-creation/readback workflow; then use its verified ID. |
| `readingList` | `{ "action": "preserve", "tag": null }` or `{ "action": "add", "tag": "reading-list" }`; addition is scoped to newly imported records and requires `importNew: true`. |
| `importNew`, `attachPdf` | Explicit booleans reflecting authorized operations. Existing-only requires `importNew: false`. Neither flag marks a paper read. |
| `purchasing` | Explicit prohibition or bounded authorization as shown below. |
| `maxPapers` | Positive integer ceiling or null for no paper-count ceiling. Search/extraction budgets remain explicit at the underlying tools. |

Selection shapes, with synthetic IDs:

```json
{"type":"records","recordIds":["record-a","record-b"]}
{"type":"list","id":"ordinary-list-a"}
{"type":"smart-list","id":"smart-list-a"}
{"type":"tags","tags":["topic-a","topic-b"],"match":"all"}
{"type":"tags","tags":["topic-a","topic-b"],"match":"any"}
{"type":"none"}
```

These are separate alternative objects, not one JSON document. Empty lists of record IDs/tags are not a shortcut for the whole library.

Prohibit orders explicitly:

```json
{
  "mode": "forbid",
  "authorization": null,
  "currency": null,
  "maxPerArticle": null,
  "maxTotal": null,
  "maxArticles": null
}
```

Authorized mode requires `mode: "authorized"` and the actual human authorization evidence/reference in `authorization`. `currency` is a three-letter uppercase code or explicit null; `maxPerArticle`, `maxTotal` and `maxArticles` are positive limits or explicit null when not specified. A monetary limit requires its currency; currency may be null only when both monetary limits are null. Null is an unspecified limit, not permission for unbounded spending. Preserve the human's actual finite paper/order scope instead of inventing budgets or requesting redundant confirmation to fill these fields. Keep quoted account, article/version, fees and rights in private transaction evidence, follow current acquisition policy, and reconcile uncertain orders. A budget is a ceiling, not an instruction to buy every paper.

## Evidence input

Start with the complete example rather than inferring a contract from the HTML. The required top-level fields are `schemaVersion`, matching `requestId`, `title`, `preparedAt`, `summary`, `papers`, `claims`, `examples`, `synthesis`, and `coverage`. An unknown preparation time is null, not a generated date.

For each paper, retain exact record identity where present, bibliographic version/dates and source URLs, source coverage, located observations, interpretation, limitations and operation outcomes. `origin` records the source route (existing selection or new discovery); `libraryStatus` distinguishes `existing`, `newly-imported`, `not-saved` and `uncertain`. A discovered duplicate can therefore have new origin and existing library status without a second import or new-paper reading-list change. `sourceCoverage` includes `level`, `detail`, explicit `sourceFingerprint` (null or a `{ "kind": "sha256" | "version-url" | "snapshot", "value": "..." }` object) and `inspectedAt` (actual UTC time or null). Retain the exact source bytes/snapshot privately; a supplied fingerprint is not independently authenticated by the renderer.

Use stable local IDs for papers, observations and locations. A claim, example or synthesis item has `id`, `text`, `citations` and `boundary`; each citation names `paperId` and nonempty `observationIds`, and each observation names the supporting `locationIds`. Inspect the actual locations: valid references do not prove valid support. Examples and synthesis use the same citation structure as claims, and may be empty when unsupported.

Every paper has separate outcomes for `import`, `pdfAttachment`, `tags`, `destinationList`, `readingList` and `purchase`. Each outcome explicitly supplies `status`, `detail`, `verification` and `cost`. A verified outcome requires a method, receipt/reference and actual UTC `checkedAt`; a verified purchase additionally requires the actual cost and currency. For nonverified outcomes, verification is null; failed/uncertain outcomes explain the problem. A library outcome cannot be verified without a resulting record ID. Use opaque receipt references in distributable evidence, retaining the private receipt separately.

Coverage reports the library and discovery scopes independently, including all screened library record IDs/snapshot (even records excluded from the brief) or actual queries, matched/screened counts, status and limitations. “Complete” means this declared bounded source scope was checked, never all literature. Unrequested source modes stay `not-requested`. A partial/failed source needs an explanation; search errors are not zero results. Requested operations may be pending while the brief remains useful. Never change evidence or outcome labels merely to obtain a complete badge.

## Offline example and real-run handoff

From this skill directory, using an existing Node runtime:

```sh
node scripts/brief.mjs validate-request --request assets/example-request.json
node scripts/brief.mjs validate-evidence --request assets/example-request.json --evidence assets/example-evidence.json
node scripts/brief.mjs render --request assets/example-request.json --evidence assets/example-evidence.json --out /tmp/scout-brief-example
```

The output path is an example, must not exist, and should be changed for subsequent runs. The helper refuses overwrite. No purchase, source retrieval or library change is performed by these commands. Open the emitted HTML and inspect screen/print output; preserve JSON and plain text alongside it.

For a real run, first resolve and validate a private `request.json`, then execute only its authorized source selection/acquisition/organization using the existing tools. Preserve snapshots and receipts outside the repository. Write inspected observations and judged synthesis to a private `evidence.json`, validate that pair, render to a new private destination, and inspect it. Report the output location and remaining gaps without exposing private source material in plugin fixtures.

## Optional figure extraction

Both helpers below belong to the private `readcube` plugin on the optional ReadCube route. Skip this section without it.

For a current attached PDF, the existing `export_reading_region` operation returns a PNG from an explicit page/region with its manifest. Its rendered region uses top-left pixels at the selected DPI. Follow the reading and annotations reference of the `readcube:readcube-research-workflows` skill (its `references/reading-and-annotations.md`) for the exact coordinate contract.

The local PDF figure extractor bundled with the `readcube` plugin (documented in the `readcube:readcube-research-workflows` skill's `references/figure-extraction.md`) is independent of brief rendering. Its packaged CLI is `node PLUGIN_ROOT/dist/extract-figure.js REQUEST_JSON`. The installed `readcube` plugin's directory is two levels above the directory that holds the installed `readcube-research-workflows` skill's `SKILL.md` (`PLUGIN_ROOT/skills/readcube-research-workflows/SKILL.md`). It takes an inspected local PDF, explicit one-based physical page, crop in displayed top-left points, desired PNG/SVG formats and PNG DPI, source provenance and a new destination. Read its exact CLI/schema before calling it; never pass pixel coordinates as points. Inspect caption and crop content, preserve hashes/geometry/renderer metadata and the original PDF, and disclose raster content inside SVG. Neither helper detects the right figure from a caption or validates its scientific interpretation. A brief does not depend on running either helper.
