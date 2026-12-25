# Install Literature Scout

Choose your host below. Restart the session after installation, then try the [discovery request](../README.md#try-it-in-your-agent) with two papers you know.

| Host | Installation |
| --- | --- |
| Claude Code | `claude plugin marketplace add mlgill/literature-scout` then `claude plugin install literature-scout@literature-scout` |
| Codex | `codex plugin marketplace add mlgill/literature-scout` then `codex plugin add literature-scout@literature-scout` |
| Antigravity | From a local checkout, run `agy plugin install ./plugins/literature-scout` |

The plugin directory contains `skills/discovery-intake/SKILL.md`. Keep private settings outside this directory because clients may replace it on update. Use the [standalone installer](../plugins/literature-scout/scripts/install-discovery-skill.mjs) only when you need a fixed skill directory, such as for the optional service. Avoid loading two copies under the same name.

## Operating systems

Discovery and offline workflows run on macOS and Linux with Node.js 22.18+ (24.2+ on Node 24), plus Python 3.11+ and `uv` for public topic searches. Live testing on macOS covered Zotero reads; the full Scout save, tag and collection flow was tested with synthetic data only, and Linux tests use fixtures. Scout filing requires native macOS approval dialogs. Optional Keychain and 1Password integration, service administration and Nitro OCR (optional text recognition for scanned PDF pages in the separate attachment workflow) also require macOS.

## Update existing callers

The plugin name is still `literature-scout`, and each skill has one name with no aliases. Before upgrading, update saved prompts, scheduled instructions and paths **inside the plugin** using this table. Keep any host prefix, such as `literature-scout:`.

| Previous skill or directory | Current skill or directory |
| --- | --- |
| `readcube-discovery-intake` | `discovery-intake` |
| `readcube-metadata-repair` | `metadata-repair` |
| `readcube-research-brief` | `research-brief` |

For example, the settings checker lives at `skills/discovery-intake/scripts/check-settings.mjs`, and the metadata skill links to its sibling discovery directory. Keep the complete plugin together. If a caller depends on the old layout, keep it on the previous version until you can update and test it.

Keep existing standalone installations and their release jobs pinned until you can update and verify the source paths, dependent skills and callers together. Installing `discovery-intake` into a `readcube-discovery-intake` directory leaves the folder name out of sync with `name: discovery-intake` and can duplicate the plugin skill. Do not copy individual skills into an existing installation. Leave standalone paths, credential helpers, `READCUBE_WORKFLOW_SETTINGS`, vocabulary and history locations unchanged.

A service upgrade needs its own backup and [verification](../plugins/literature-scout/pocketbase-pilot/REPRODUCING.md). Check the installed names and run the [offline example](research-brief.md) in a disposable copy before resuming scheduled work.
