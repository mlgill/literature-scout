# Contributing to Literature Scout

## Find the boundary

The plugin keeps three skills under `plugins/literature-scout/skills`. The complete checkout also has Python scripts under `plugins/literature-scout/scripts`. A standalone discovery skill lacks those scripts.

| Change | Entry point | What must remain true |
| --- | --- | --- |
| Recommendations and exports | `scripts/multi-discovery.mjs` | Send only approved seeds and keep sources when grouping results. |
| Zotero filing | `discovery-intake/scripts/zotero-filing.mjs` | Check duplicates before import and verify each approved change. |
| Selection or rendering | `research-brief/scripts/brief.mjs` | Bind the provider, library, identity, revisions, order and evidence. Never collapse distinct records by DOI. |
| Public search | `public-discovery.py` | Show public destinations before dispatch. Keep private seed metadata local. Preserve per-source failure, coverage and rank. |
| Reviewed changes | `discovery-intake/scripts/zotero-review.mjs` | Check the exact authorized change against the trusted capture and journal. The checker cannot supply consent. |
| Existing intake | `discovery-intake/scripts/intake-workflow.mjs` | Keep purchase restrictions, approved plans, append-only history and unknown outcomes intact. |

For another provider, specify its capability and revision semantics first. Add a versioned mapping for explicit records and direct list membership. Prove a complete selection with genuine result envelopes from a synthetic boundary. Reject incomplete or mismatched inputs. Keep screening, ranking, evidence decisions and rendering in Scout. Do not add a provider by silently falling back to an existing account.

## Run the checks

From the root, use Node.js 22.18+, Python 3.11+ and uv. Package installation and the initial format check can fetch tools.

```sh
npm ci --ignore-scripts
npm run format:check
npm test
npm run test:python
```

Exercise the [brief example](docs/research-brief.md) in a disposable checkout. For provider changes run the actual CLI with synthetic captured results and check what reaches the reader. Report the OS, versions, tested commit, commands, skipped cases and any unverified desktop behavior. Use a fresh private directory for outputs.

CI uses Linux. Run platform-specific tests on macOS too. Chromium, PocketBase and Kopia checks can skip when the corresponding binaries are missing. A passing subset does not certify the optional service. See [full service verification](plugins/literature-scout/pocketbase-pilot/REPRODUCING.md#tests-and-acceptance) before claiming that coverage.

## Keep examples portable

Use invented titles, paths, keys and diagrams. Never commit a local setup, session data, journal, private route, exported record or copyrighted paper. Report sensitive findings privately. Include provenance and applicable [license notices](THIRD_PARTY.md) for reused material. Check documentation links from the file that contains them.
