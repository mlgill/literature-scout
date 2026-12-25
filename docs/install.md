# Install Literature Scout

Choose your host below. Restart the session after installation, then try the [discovery request](../README.md#try-it-in-your-agent) with two papers you know.

| Host | Installation |
| --- | --- |
| Claude Code | `claude plugin marketplace add mlgill/literature-scout` then `claude plugin install literature-scout@literature-scout` |
| Codex | `codex plugin marketplace add mlgill/literature-scout` then `codex plugin add literature-scout@literature-scout` |
| Antigravity | From a local checkout, run `agy plugin install ./plugins/literature-scout` |

The plugin directory contains `skills/discovery-intake/SKILL.md`. Keep private settings outside this directory because clients may replace it on update. Keep the complete plugin directory together so sibling skill links stay intact. Use the [standalone installer](../plugins/literature-scout/scripts/install-discovery-skill.mjs) only when you need a fixed skill directory, such as for the optional service; a standalone discovery skill copy does not include the plugin-level scripts under `plugins/literature-scout/scripts`. Avoid loading two copies under the same name. For the optional PocketBase service, take a backup and run [verification](../plugins/literature-scout/pocketbase-pilot/REPRODUCING.md) before upgrading.

## Operating systems

Discovery and offline workflows run on macOS and Linux with Node.js 22.18+ (24.2+ on Node 24), plus Python 3.11+ and `uv` for public topic searches. Live testing on macOS covered Zotero reads; the full Scout save, tag and collection flow was tested with synthetic data only, and Linux tests use fixtures. Scout filing requires native macOS approval dialogs. Optional Keychain and 1Password integration, service administration and Nitro OCR (optional text recognition for scanned PDF pages in the separate attachment workflow) also require macOS.
