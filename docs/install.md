# Install Literature Scout

Choose your host below. Restart the session after installation, then try the [discovery request](../README.md#try-it-in-your-agent) with two papers you know.

## Install with npm

Install the plugin files in your home directory, then run the commands for your host in the same terminal.

```sh
npm install --prefix "$HOME/.local/share/literature-scout" literature-scout
scout="$HOME/.local/share/literature-scout/node_modules/literature-scout"
```

**Claude Code**

```sh
claude plugin marketplace add "$scout"
claude plugin install literature-scout@literature-scout
```

**Codex**

```sh
codex plugin marketplace add "$scout"
codex plugin add literature-scout@literature-scout
```

**Antigravity**

```sh
agy plugin install "$scout/plugins/literature-scout"
```

## Install from GitHub

| Host | Installation |
| --- | --- |
| Claude Code | `claude plugin marketplace add mlgill/literature-scout` then `claude plugin install literature-scout@literature-scout` |
| Codex | `codex plugin marketplace add mlgill/literature-scout` then `codex plugin add literature-scout@literature-scout` |
| Antigravity | From a local checkout, run `agy plugin install ./plugins/literature-scout` |

## Plugin files

The plugin directory contains `skills/discovery-intake/SKILL.md`. Keep private settings outside this directory because clients may replace it on update. Keep the complete plugin directory together so sibling skill links stay intact. Use the [standalone installer](../plugins/literature-scout/scripts/install-discovery-skill.mjs) only when you need a fixed skill directory, such as for the optional service. A standalone discovery skill copy leaves out the plugin-level scripts and the sibling skills, so seed searches, topic searches and Zotero filing need the full plugin. Avoid loading two copies under the same name.

Seed searches, topic searches and Zotero filing do not need the optional [PocketBase workflow-state service](../plugins/literature-scout/pocketbase-pilot/README.md) (Zotero filing uses the local Zotero MCP server instead). That service stores shared state for coordinated intake only. If you host it, take a [backup](../plugins/literature-scout/pocketbase-pilot/REPRODUCING.md#back-up-the-running-service) before upgrading.

## Requirements

Use Node.js 22.x (22.18+) or 24.2 or later. Public topic searches also use Python 3.11 or later. See [limitations](../README.md#limitations) for tested platforms.

## Check a source checkout

From the repository root, run `npm ci --ignore-scripts`, `npm run format:check`, `npm test` and `npm run test:python` (`format:check` and `test:python` use `uv`). See the [standard verification instructions](../plugins/literature-scout/pocketbase-pilot/REPRODUCING.md#tests-and-acceptance) for the optional service and browser checks.
