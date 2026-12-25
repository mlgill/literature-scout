# Install Literature Scout

Distribution is on hold, so install the complete plugin directory from your private copy. Replace the repository placeholder with its location, then restart the session after installation.

| Host | Installation |
| --- | --- |
| Claude Code | `claude plugin marketplace add SCOUT_REPOSITORY_URL` then `claude plugin install literature-scout@literature-scout` |
| Codex | `codex plugin marketplace add OWNER/literature-scout` then `codex plugin add literature-scout@literature-scout` |
| Antigravity | From the checkout use `agy plugin install ./plugins/literature-scout` |

The plugin directory contains `skills/discovery-intake/SKILL.md`. Keep private settings outside this directory because clients may replace it on update. Use the [standalone installer](../plugins/literature-scout/scripts/install-discovery-skill.mjs) only when a fixed skill directory is required, such as for the optional service. Avoid loading two copies under the same name.

## Update existing callers

The plugin still uses the name `literature-scout`. Each skill has one name. Before switching versions, update saved prompts, scheduled instructions and paths **inside the plugin** using this table. Keep any host prefix, such as `literature-scout:`.

| Previous skill or directory | Current skill or directory |
| --- | --- |
| `readcube-discovery-intake` | `discovery-intake` |
| `readcube-metadata-repair` | `metadata-repair` |
| `readcube-research-brief` | `research-brief` |

For example, the settings checker now lives at `skills/discovery-intake/scripts/check-settings.mjs`. The metadata skill links to its sibling discovery directory. Keep the complete plugin together. If a caller needs the old layout, keep it on its previous version until you can update and test it. The new plugin does not register aliases.

Keep existing standalone installations and their release jobs pinned until you can update and verify the source paths, dependent skills and callers together. Installing the new skill into `readcube-discovery-intake` would leave the directory name out of sync with `name: discovery-intake` and could duplicate the plugin skill. Do not copy individual skills into an existing installation. Leave standalone paths, credential helpers, `READCUBE_WORKFLOW_SETTINGS`, vocabulary and history locations unchanged.

A service upgrade needs its own backup and [verification](../plugins/literature-scout/pocketbase-pilot/REPRODUCING.md). Check the installed names and run the [offline example](../README.md#try-a-brief) in a disposable copy before resuming scheduled work.

## Operating systems

Use macOS for reviewed Zotero filing (`plan`/`file` via Zotero MCP `--agent-writes`, which relies on macOS native approval dialogs and desktop checks), the existing Keychain and 1Password integration, Nitro OCR and optional service administration. Linux runs offline and local Zotero reads, briefs, filing `choices`, discovery tools and tests. Windows is not supported.
