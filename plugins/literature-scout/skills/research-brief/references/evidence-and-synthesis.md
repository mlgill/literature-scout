# Evidence and synthesis

Write to the research question, using the explicit evidence JSON contract and synthetic example in the workflow guide. Populate observations from inspected sources before constructing broader claims. The helper can reject broken references and missing fields; the agent must decide whether the actual evidence supports the language used.

## Capture evidence before synthesis

Keep an immutable private snapshot of the resolved selection and current records. Bind each paper to its library/record identity when present, verified identifiers, bibliographic version and dates, exact file hash or explicit absence, evidence source URL, and checked time. Preserve unknown dates/versions as null or clearly described unknowns. Never make up a DOI or infer dates from it. Newly discovered unsaved papers use their explicit local evidence identity and public source provenance; they must not acquire invented library record IDs.

For current attached PDFs, `export_reading_packet` captures original bytes and current metadata; `read_reading_evidence` rereads the selected pages with source-stability checks. Retain packet/source fingerprints, file hash, and one-based physical PDF pages. Printed labels, sections, table/figure numbers and HTML anchors are additional locators only when verified. Chunk sets exceeding the tool's per-packet paper limit explicitly, retaining each packet's membership and coverage. A changed source requires refreshed evidence or an explicit historical-snapshot qualification, not silent reuse as current.

Record extracted pages, textless or truncated pages, available full text, abstract-only sources, missing PDFs and failed accesses independently. For a public/local PDF not attached in the library, use the existing acquisition receipt and verified local bytes, then source-grounded page extraction; do not import merely to make reading possible. Keep acquisition and attachment status separate. Full-text availability does not mean every page was reviewed.

## Paper-specific evidence

Each paper's account should contain:

- **Finding:** what the authors actually tested or reported, with the relevant numbers, metric, comparator, dataset/task and conditions. Retain uncertainty and exact cutoffs.
- **Interpretation:** what that finding means for this question, identified as the assistant's synthesis rather than a quotation or additional experimental result.
- **Limitations:** author-stated limits and separately identified limits inferred from design, data, evaluation or coverage. Say when a limit cannot be assessed because methods/full text were unavailable.
- **Evidence locations and version:** cite the exact support and the inspected version/date. Distinguish an author claim, abstract assertion, direct result, user annotation and independent replication.

Use direct quotations sparingly and exactly; synthesized prose should not look like a quote. A reference entry alone is insufficient to establish support. When two sources conflict, inspect the underlying conditions and report agreement, contradiction, or unresolved comparability. Do not compare benchmark numbers as a ranking when datasets, splits, metrics or access conditions differ.

## Broader claims and concrete examples

A useful broader claim combines a clear statement with supporting paper evidence, a concrete example, and its boundary. The boundary explains which tasks, data, model families, versions or study designs are covered and which inference remains uncertain. One narrowly scoped paper may support a narrow claim; do not manufacture cross-paper consensus. Absence of supporting papers in this bounded search is not evidence that none exist.

Link supporting observations to each claim and retain contradicting evidence as first-class evidence, not a footnote hidden by positive synthesis. If the selected sources do not support the proposed claim, narrow it, label it an unresolved hypothesis, or omit it. Examples must come from the cited evidence or be explicitly hypothetical illustrations; never fabricate a measured result. A table entry, worked example, evaluation failure or observed case is often more informative than a vague list of themes.

The synthesis should connect these claims to the user's question, explain what is established and what is still uncertain, and identify evidence needed to distinguish competing explanations. Avoid recommendations whose confidence exceeds the inspected material. An empty source set can produce a coverage report, not invented findings.

## Mechanical checks and review

Run the deterministic request/evidence validators before rendering. They enforce the implemented schema, references and file-output rules. They do not fetch sources, authenticate provenance, assess relevance, check quotation fidelity, infer missing context, or prove scientific correctness. Review representative claims against their exact locations, all important numerical claims, and any contradictory finding before delivery.

Inspect the HTML in screen and print modes for clipped citations, long titles, page breaks, legible tables and source coverage. A successful render/print or passed test is only artifact validation. Keep a brief's reader-facing references free of credential-bearing/signed URLs and private receipt paths. Retain detailed receipts privately and summarize library/acquisition status honestly in the artifact.
