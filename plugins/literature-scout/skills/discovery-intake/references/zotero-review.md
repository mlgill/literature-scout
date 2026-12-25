# Review one local Zotero proposal

For an explicitly selected Zotero personal library only, the trusted host can check a proposed import, repair or organization action offline. The script makes no network calls and cannot apply a change. Keep any other provider's routes and settings separate. A refusal never authorizes a provider switch.

## Resolve the evidence first

- For journal article or preprint intake use the same source review, normalized identifiers, date rules, version comparisons and prior-intake checks as [coordinated intake](coordinated-intake.md). Keep the supporting record of the identity decision. Zotero's candidate check covers normalized title, DOI and URL across current nontrashed top-level entries. It does not establish novelty across different titles, arXiv versions, deleted records, or historical intake. Resolve these separately. Do not fabricate a library snapshot for that coordinator or record a Zotero action in its checkpoints.
- For repairs follow the [metadata evidence rules](../../metadata-repair/SKILL.md). Use exact versions, the resolved field scope and source order. Preserve disputed fields. Save per-field previous and proposed values, citations and version evidence privately. Reference that record in the action's evidence field. The check cannot assess scientific support.
- Keep every unresolved conflict or identity ambiguity in the private request's unresolved array. Any entry stops review. Resolve independently or scope a new request to justified fields only. Do not remove conflicts to pass validation.
- Choose one explicit action as defined by [import and repair](https://github.com/mlgill/zotero-mcp/blob/main/imports.md) or [tags, notes and collections](https://github.com/mlgill/zotero-mcp/blob/main/organization.md). Re-read the exact item and revision before each edit. Ordinary membership is separate from tags or saved searches. Never infer a tag or collection from another provider's rule. A successful import alone establishes neither filing nor PDF receipt.

## Trusted host protocol

Use a dedicated, explicitly authorized writer session and operator-controlled journal. Keep captures private, outside source control and the model's writable area. Route the original MCP results directly, including the single JSON text content block. Never use model-transcribed files. The digest binds a plan but cannot authenticate the host, verify who approved it or establish current journal state. Trust only the same uninterrupted connection and confirm the journal with its operator before reporting completion. If this is unavailable, stop.

Freeze request.json **before** calls. Replace the example server ID with the independently pinned server ID. Supply UTC timestamps with milliseconds for the start and the chosen expiry within Zotero MCP's ten-minute review window.

```json
{
  "scope":{"contract":1,"provider":"zotero","connection":"FIXTURE","library":"users/0"},
  "startedAt":"2026-01-01T12:00:00.000Z",
  "expiresAt":"2026-01-01T12:05:00.000Z",
  "action":{"kind":"import_article","fields":{"title":"Synthetic study"},"evidence":"Private decision A"},
  "unresolved":[]
}
```

Run from the discovery skill directory. At each step save a separate capture file retaining the preceding fields. Never modify the original request.

1. Capture `tools` as the names from the host's tools/list and `capabilities` as the exact result from library_capabilities. Require contract 1, writes enabled, library_preview and library_apply. For import also require library_inventory. Pass only contract, connection and library from scope in tool requests.
2. For import only, add `inventory` from library_inventory with that scope and the exact action.fields. Run `node scripts/zotero-review.mjs inventory request.json holdings.json`. A search, selection, partial response, stale observation or potential match stops the workflow. Inspect any candidates manually. The result no_title_or_doi_match covers only these checks.
3. Add `preview` from library_preview with the scope, action and expiresAt. Run `node scripts/zotero-review.mjs preview request.json proposal.json`. Compare the actual diff and preserved fields with the private evidence. **Stop here for review-only work.** No successful review is permission to write.
4. Only on a separately requested change may the trusted host submit the exact digest once to library_apply. Scout's own filing path requires operator approval through the independent Mac review window and Zotero's single-use dialog; terminal mode is a separate Zotero MCP mode, not an alternative switch for Scout filing. Never automate consent. Add `receipt` from that call and have the trusted host run `node scripts/zotero-review.mjs receipt request.json completed.json "$JOURNAL"`. The offline receipt checker can verify a separate host session, including Zotero MCP terminal mode, under the same consent and receipt checks. Supply the same private canonical absolute journal directory that the operator supplied to the provider. Keep this path and its trusted ancestors outside model control. Never take it from a capture or model input. Pause other writers during verification. The verifier checks the provider's durable intent and outcome, including the new key, and refuses unresolved markers. A verified_provider_receipt records the provider's readback of this one action. It does not assert that a historical state is still current.
5. If any result is missing, mismatched, uncertain or interrupted, stop. Inspect the provider journal with the operator and reconcile against current authoritative state before planning another change. Never retry blindly.

## From discovery to a draft

Obtain the approved local report from [public discovery](public-discovery.md). Keep the files in an owner-only local directory outside repositories and cloud folders. Use a private selection file containing a single identifier such as {"identifier":"https://doi.org/10.1234/example"}. From the skill directory run

    node scripts/candidate.mjs REPORT SELECTION ABSOLUTE_NEW_OUTPUT

This matches a DOI or URL to a single eligible observation. It makes no network call. It refuses ambiguous records and article types it cannot map. Review the original candidate and publication status independently. A DOI on an arXiv record can refer to a later publication, so resolve that case separately. Corporate and structured author names can be carried from Crossref. Other name strings stay in the original observation until reviewed. Older reports can lack type information. Never invent a type to pass the check.

The output includes the original observation and a proposed action. Before using it, check the title, authors, identifier, version, dates, abstract and evidence. Explicitly resolve any omitted fields. An article or preprint is only a candidate until the full inventory, review, authorization and verified readback above. Do not hand a Zotero action to another provider. Preserve the selected provider's own permission and evidence contract.

Reports with the same DOI from multiple sources, even agreeing ones, need source reconciliation. Keep all observations and choose the authoritative fields before proposing a manual action. The resolver stops if a malformed sibling prevents checking for duplicates. Do not discard conflicting rows or infer that no duplicate exists. Preserve source markup in the observation and inspect it before accepting abstract text.
