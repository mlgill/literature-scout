# Topic tagging after metadata repair

Required for every newly saved paper on a requested intake run. Run after the metadata check/repair phase, even when some bibliographic fields or the main PDF remain unavailable. Existing tags are not reliable training labels: earlier assignments included substantial errors. Read the paper's title and abstract; consult the available main PDF when the distinction depends on methods or architecture. A keyword hit, cited method, generic neural network, or possible future application is not sufficient evidence.

## Vocabulary and authority

The table describes 23 canonical tag names from the live personal library on 2026-10-04. The owner confirmed that `nms` was a mistake for `nmr`; do not assign or recreate `nms`. She also explicitly defined `vendor-models` as a named vendor's foundation-model family. The remaining descriptions are working definitions for consistent assignment, not evidence that every existing assignment is correct or that all topic boundaries have been individually approved. Revalidate the live vocabulary each run; do not recreate a tag that the owner has removed. Do not infer the meanings of newly encountered tags from their names alone.

Use existing topics additively when the paper provides supporting evidence. Ask the owner before creating a new topic, renaming/merging/retiring an existing topic, or materially broadening its meaning. The owner may request new topics at any time. If no existing topic fits, report the gap and a proposed topic for approval rather than forcing a tag. Do not bulk-retag older papers under these definitions without a separate request.

| Exact tag | Include | Exclude or boundary |
| --- | --- | --- |
| `llm` | Language-model methods, training, evaluation and applications, including language-model agents and biological/chemical sequence language models. | Generic deep learning, CNNs, GNNs or a transformer used only as a non-language feature encoder do not qualify by themselves. |
| `chemllm` | Language models applied to chemical knowledge, molecular tasks, reaction/synthesis planning or chemical reasoning. | General agents with merely hypothetical chemistry applications; unrelated biomedical text tasks. Usually also `llm`. |
| `scientific-agents` | Agents that plan, execute, coordinate or evaluate scientific research workflows; scientific discovery and research-agent benchmarks. | Generic coding agents, memory, search or optimization with no demonstrated scientific-workflow contribution. Transfer potential alone is insufficient. |
| `reasoning` | Reasoning methods or explicit evaluation of multi-step inference, mechanistic explanation, hypothesis testing or scientific judgment. | The word “reasoning,” routine prediction, or an agent executing tools without a reasoning-focused contribution. |
| `benchmark` | A substantive evaluation resource, comparative assessment, evaluation protocol or study of evaluation validity. | Merely testing a new method on an existing benchmark. |
| `dataset` | Creation, release, curation or substantive characterization of a reusable data resource. | Merely using a dataset. Can accompany `benchmark` when both contributions are substantial. |
| `reactions` | Chemical reaction prediction, classification, mechanism, conditions, reaction networks or reaction-data methodology. | Chemistry or binding studies with no reaction-focused contribution. |
| `retrosynthesis` | Backward synthesis prediction, precursor disconnection, route search/planning or evaluation of retrosynthetic methods. | Forward-only reaction prediction or general molecular generation. Can accompany `reactions`. |
| `equivariant` | Symmetry-equivariant/covariant deep learning and associated network architectures, including substantive development, analysis, evaluation or application. | Dynamics, 3D geometry, conventional CNNs/GNNs, invariant outputs or incidental citations alone are insufficient. Preserve plausible associated-network papers when uncertain; inspect methods before deciding. Do not require architectural novelty if the network is a substantive subject. |
| `scrna` | Single-cell RNA sequencing/transcriptomics, its analysis, modeling, integration and biological applications. | Generic genomics or single-cell work without a transcriptomic component. |
| `perturb-seq` | Perturb-seq and related single-cell transcriptomic perturbation assays, datasets, response models and evaluation. | Observational single-cell analysis without a perturbation contribution. Can accompany `scrna`. |
| `nmr` | Nuclear magnetic resonance methods, spectra, structure, dynamics, prediction, analysis and NMR-centered applications. | Incidental NMR characterization of a synthesized compound. |
| `nus` | Non-uniform sampling and reconstruction in NMR. | Generic undersampling or unrelated signal reconstruction. Usually also `nmr`. |
| `biologics` | Therapeutic biologics, their engineering, development or comparison with other therapeutic modalities. | Protein biology alone; not every protein-design paper concerns therapeutics. |
| `power-law` | Scaling-law relationships between model/data/compute scale and performance, including empirical or theoretical studies. | A large model or dataset without a substantive scaling-law analysis. |
| `peft` | Parameter-efficient model adaptation, including adapters, low-rank adaptation and learned prompt/prefix methods. | Full-model fine-tuning or ordinary text prompting. |
| `prefix-tuning` | Learned continuous prefixes supplied to transformer layers as the adaptation mechanism. | Ordinary prompt wording, in-context examples or other PEFT methods without prefix tuning. Usually also `peft`. |
| `prompt-tuning` | Learned soft/continuous input prompts used to adapt a model. | Manual prompt engineering or generic prompting. Usually also `peft`. |
| `self-attention` | Self-attention mechanisms, architecture, analysis or attention-focused methods as a substantive contribution. | Every paper using a transformer. Inspect methods if the attention type is unclear. |
| `ocsr` | Optical chemical structure recognition: recovering molecular/Markush structures from images or documents. | General OCR, chemical text extraction, or molecular generation. |
| `ai-safety` | Misuse, harmful capabilities, alignment, controllability and safety risks or mitigations for AI, including chemical/bio dual use. | Ordinary model error or reliability benchmarking without a safety-risk focus. |
| `vendor-models` | A named vendor's foundation-model family: its development, methods, substantive use, adaptation or evaluation. | Generic vendor affiliation, GPU use, chemistry models or datasets do not qualify without a supported connection to that model family. Existing assignments are not proof of that connection. |
| `reading-list` | Workflow marker for newly imported intake papers, not a scientific topic. | Never remove because metadata repair, topic tagging, reading or PDF retrieval is complete. Only the owner removes it, or explicitly asks for its removal. |

## Apply and verify

1. Re-read the exact saved record after metadata repair. Record the evidence and reason for each proposed existing tag, plus ambiguities or missing evidence. Use the smallest set that describes substantive content; no tag quota or keyword-only assignment. The scientific subject and methodological contribution may warrant several tags.
2. Preview additive `add-tags` for that record, containing only evidence-backed existing tags that are missing. An already correct tag is a verified no-op. Do not remove tags, change reading state, or change memberships. Keep `reading-list` even after all enrichment is done.
3. Save the original record, reasoning, full preview and a dispatch marker privately before confirmation. Confirm the exact preview, preserve the receipt, then `get_paper` to verify the expected tag union and unchanged unrelated metadata. Stop on an unknown outcome; reconcile exact state before any new plan. Never retry an unknown write blindly.
4. Record topic-tagging separately from the immutable `complete_save` history event, just like metadata repair. Do not invent a new coordinator operation or reopen the save chain. The final private run receipt reports `verified`, `no-op`, `pending-evidence`, `needs-topic-approval` or `outcome-unknown` per paper, proposed/applied tags, evidence, and unresolved work. Failed or unresolved tagging does not undo an import or trigger a replacement record.

The intake run report must distinguish saved papers, metadata repair, topic tagging and main-PDF availability. Do not call enrichment complete if topic review was skipped. A verified review can conclude that no existing topic fits; retain the paper with its intake marker and report the taxonomy gap.
