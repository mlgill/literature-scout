# Topic tagging after metadata repair

Required for every newly saved paper on a requested intake run. Run after the metadata check/repair phase, even when some bibliographic fields or the main PDF remain unavailable. Existing tags are not reliable training labels: earlier assignments included substantial errors. Read the paper's title and abstract; consult the available main PDF when the distinction depends on methods or architecture. A keyword hit, cited method, generic neural network, or possible future application is not sufficient evidence.

## Vocabulary and authority

Read the single maintained vocabulary selected by `topic_vocabulary_path` in workflow settings before every tagging task. Relative paths resolve against the discovery-intake skill directory; absolute paths are explicit overrides. The bundled source is [topic-vocabulary.json](topic-vocabulary.json). Use `scripts/topic-vocabulary.mjs` to load/validate it and intersect definitions with a fresh live tag inventory. Discovery, one-off additions and scoped library enrichment all consume this same source, not copies or cached per-use-case lists. Definitions are working boundaries, not proof that existing assignments are correct. The owner explicitly defined `vendor-models` as a named vendor's foundation-model family.

The helper accepts the MCP inventory's `{name,count,paperIds}` entries directly. Legacy records with omitted tag metadata can leave `complete: false` despite `scanComplete: true`; preserve that gap and `unknownTagRecordIds`. Positively observed known tags remain eligible, but unobserved definitions are unknown, not globally absent. Unknown record tag fields and unknown tag meanings are separate problems. Neither an incomplete scan nor a complete absent result authorizes recreating tags.

An unknown live tag has no established meaning: ask for its definition before automatic reuse. An absent defined tag must not be recreated implicitly. Retired tags remain excluded even if found live; `nms` is the explicitly retired mistake for `nmr`. Workflow markers are separate from scientific topics.

Use existing topics additively when the paper provides supporting evidence. Ask the owner before creating, renaming, merging, retiring or materially broadening a topic. After an approved change, update this single maintained vocabulary and deploy it with the skill; verify the live change separately. All later use cases load the updated definitions. A new topic definition is not a recurring discovery subscription: do not write the interest profile or create scheduling configuration. Never bulk-retag older papers without the scoped request.

## Apply and verify

1. Re-read the exact saved record after metadata repair. Record the evidence and reason for each proposed existing tag, plus ambiguities or missing evidence. Use the smallest set that describes substantive content; no tag quota or keyword-only assignment. The scientific subject and methodological contribution may warrant several tags.
2. Preview additive `add-tags` for that record, containing only evidence-backed existing tags that are missing. An already correct tag is a verified no-op. Do not remove tags, change reading state, or change memberships. Keep `reading-list` even after all enrichment is done.
3. Save the original record, reasoning, full preview and a dispatch marker privately before confirmation. Confirm the exact preview, preserve the receipt, then `get_paper` to verify the expected tag union and unchanged unrelated metadata. Stop on an unknown outcome; reconcile exact state before any new plan. Never retry an unknown write blindly.
4. Record topic-tagging separately from the immutable `complete_save` history event, just like metadata repair. Do not invent a new coordinator operation or reopen the save chain. The final private run receipt reports `verified`, `no-op`, `pending-evidence`, `needs-topic-approval` or `outcome-unknown` per paper, proposed/applied tags, evidence, and unresolved work. Failed or unresolved tagging does not undo an import or trigger a replacement record.

The intake run report must distinguish saved papers, metadata repair, topic tagging and main-PDF availability. Do not call enrichment complete if topic review was skipped. A verified review can conclude that no existing topic fits; retain the paper with its intake marker and report the taxonomy gap.
