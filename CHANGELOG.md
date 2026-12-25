# Changelog

Newest first.

## 0.3.13

- Searches stop at the shortlist by default. Set `after_screening` in the settings file to file relevant papers with your chosen tag. A request for one run takes precedence.
- For shared state, update your settings to the [environment login format](plugins/literature-scout/skills/discovery-intake/references/installation.md#settings-file). Use `init-empty` to start a fresh database and `SCOUT_WORKFLOW_SETTINGS` to choose a settings file.
- The optional Scite helpers take `SCOUT_SCITE_API_KEY` from the environment.
- Public topic searches run directly with Python 3.11 or later (no `uv` required), and direct Zotero commands launch `reader.cjs` with the current Node.js executable.

## 0.3.12

Simplify discovery setup and clarify the steps for finding and downloading papers.

## 0.3.11

- The direct Zotero brief and the Zotero filing command accept any new absolute output or run directory outside a Git worktree. They no longer require a path under `~/.local/state`. Brief output stays readable by its owner only.
- The direct Zotero brief starts the reader with the Node running Scout when `/usr/local/bin/node` is absent.
- Read-only Zotero commands (`brief.mjs zotero`, `brief.mjs snapshot` and `zotero-filing.mjs zotero choices`) work with a write-capable Zotero MCP server without invoking write tools, and the Zotero docs show how to point `~/.local/share/zotero-mcp/reader.cjs` directly at `zotero-mcp/server.mjs`.
- Agents may read a direct Zotero brief when the user asks. They still stop after generation by default.
- The documentation states macOS and Linux support and drops the Windows notes.

## 0.3.10

Renamed the three skills to `discovery-intake`, `metadata-repair` and `research-brief`. Existing settings and service paths stay in place.

## 0.3.9

Keep conflicting publication versions separate during review. Preserve duplicate and reconciliation holds, verify import and attachment evidence, and check that saved work can be exported and restored. Keep repeated author names in briefs and stop collection when a provider reports an access or rate limit.

## 0.3.8

Keep ResearchRabbit CSV papers when the export marks the DOI, authors or year as missing.

## 0.3.7

Removed the experimental direct discovery collector. Existing collector batches remain local inputs. No automatic provider or library selection changed.

## 0.3.6

Select discovery sources independently of the library. Combine reviewed Semantic Scholar requests with ResearchRabbit exports or existing collector batches. Inspect provenance, date uncertainty and duplicate groups before a separate intake decision.

## 0.3.5

File one vetted candidate in an explicitly selected Zotero library with reviewed metadata, scientific tags, an intake marker and optional ordinary collection membership. Each change needs native approval. Discovery sources and defaults are unchanged.

## 0.3.4

- Find evidence across selected papers, metadata, reader notes and indexed text. Disclose incomplete coverage and verify original page citations.
- Resolve an explicit DOI or URL against local discovery reports, preserve article or preprint evidence and check current registered write receipts.

## 0.3.3

- Build local evidence briefs directly from a Zotero paper or collection. Find matching passages on selected pages and keep article notes, native annotations and embedded marks distinct. This command uses an existing trusted reader only when explicitly invoked.

## 0.3.2

- Discovery now compares candidate titles with seed titles. An abstract no longer lowers a paper’s rank. For records grouped together, Scout uses the first title in input order and retains every observation for review.

## 0.3.1

- The installation listings clarify which library selections research briefs and metadata repair accept.


## 0.3.0

- Research briefs can use versioned library snapshots and check attachment evidence. Reviewed intake and organization plans now check the provider's capabilities.
- Public discovery ranks candidates against local seeds. It accounts for unmatched title terms and missing seed matches, skips untitled records and retains usable results from the same page.

## 0.2.1

- Clarified discovery prerequisites. The skill and installation guide now state the environment-first settings precedence used by discovery commands for plugin installs and source checkouts ([issue 20](https://github.com/mlgill/literature-scout/issues/20)).
- Antigravity support: the plugin carries `.antigravity-plugin/plugin.json`, so `agy plugin install` on a checkout of `plugins/literature-scout` loads the three skills without conversion. A test requires the Antigravity manifest's name and version to match the Claude Code manifest.

## 0.2.0

- Breaking, settings format: every entry of `composition.collector.topics` needs a `seed_tag` key, a tag name or `null`, beside `list`. A topic may set `list` or `seed_tag`, not both. A settings file written for 0.1.1 fails `check-settings.mjs`, the installer and the collector with `topic_seed_tag_missing`, which `check-settings.mjs` follows with each topic's setting path (`composition.collector.topics.0.seed_tag`, …); setting both fails with `topic_list_and_seed_tag_both_set`. To update, add `"seed_tag": null` to each topic to keep the 0.1.1 behavior, or name a tag for a topic whose `list` is `null`. One-off request topics carry the same key. The collector's command line is unchanged.
- Added managed seed lists for tag-based discovery.
- The collector's printed summary and `candidates.json` list the topics whose recommendation source made no call (`recommendations_not_requested`), and the skill reports a topic with neither `list` nor `seed_tag` as "recommendations not configured" instead of leaving the gap silent. The example settings seed `protein_design` from the `protein-design` tag and leave `enzyme_kinetics` without recommendations.

## 0.1.1

- Moved topic selection into composition.collector.topics in workflow settings.
- `install-discovery-skill.mjs` names the cause when the backup's parent directory is missing or not private (`backup_parent_directory_missing`, `backup_parent_directory_not_private`) or the install parent is missing (`install_parent_directory_missing`), instead of `skill_install_failed`. `npm run verify` without arguments prints a usage line instead of a stack trace. The README says where the installed plugin lives, when to use the standalone skill copy, which settings file is the template, what the settings check does not catch, what runs without accounts, and how many tests skip without PocketBase, Kopia or Chromium. Example state names no longer use `legacy-` or `first-round-` prefixes ([issue 18](https://github.com/mlgill/literature-scout/issues/18)).
- The LAN proxy installer tests, which need macOS, moved to `install-lan-proxy.macos.test.mjs` and still skip on other systems. CI runs on Ubuntu only. The README has an operating-systems section that says which parts require macOS ([issue 16](https://github.com/mlgill/literature-scout/issues/16)).
- Discovery runs from a plugin install with no clone or `npm ci`. The full settings validator accepts the `files` backend, and `check-settings.mjs` checks a settings file without installing anything ([issue 14](https://github.com/mlgill/literature-scout/issues/14)).

## 0.1.0

- First standalone version of the three skills and optional PocketBase service.
