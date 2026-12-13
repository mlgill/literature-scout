# literature-scout

<img align="right" src="docs/assets/mascot.png" width="144" alt="A fox in a teal scarf scouting papers with a magnifying glass">

[![Node.js 22.18+](https://img.shields.io/badge/Node.js-22.18%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Requires readcube-mcp](https://img.shields.io/badge/requires-readcube--mcp-0A66C2)](https://github.com/mlgill/readcube-mcp)
[![Hosts](https://img.shields.io/badge/hosts-Claude%20Code%20%7C%20Codex%20%7C%20Antigravity-6E56CF)](#install)
[![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20offline-555555)](#operating-systems)
[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/license-CC%20BY--NC--SA%204.0-lightgrey)](./LICENSE)

Three composable agent skills for **Claude Code**, **Codex**, and **Antigravity** that survey new scientific papers, screen them against your existing library and past feedback, enrich bibliographic metadata, and render printable, source-grounded HTML evidence briefs.

- **`readcube-discovery-intake`:** Collects candidates across configured topics (ReadCube article search, list- or tag-seeded recommendations, and optional Scite citations), deduplicates by DOI and arXiv ID against your library and append-only review history, explains why each shortlisted paper matters, and imports approved picks through guarded previews.
- **`readcube-metadata-repair`:** Resolves missing or incomplete bibliographic fields (`authors`, `title`, `venue`, `year`, `abstract`, `DOI`) across OpenAlex, Scite, and the paper's main PDF—leaving unresolved fields blank rather than guessing.
- **`readcube-research-brief`:** Validates structured claim-and-evidence JSON against a research question and renders a standalone, print-ready evidence brief (`brief.html`, `brief.txt`, `brief.json`, `manifest.json`) using zero external npm dependencies.

You need Claude Code, Codex, or Antigravity, the `readcube` plugin, a Papers by ReadCube account, 1Password, and a Mac for the steps that read credentials ([details](#what-it-needs)).

**Companion projects:** Built on **[readcube-mcp](https://github.com/mlgill/readcube-mcp)** for all guarded library reads and `Preview` → `Confirm` writes, and developed alongside **[lab-meeting](https://github.com/mlgill/lab-meeting)** for multi-persona code review and bounded automated repair.

## Why "literature-scout"

A scout goes ahead of a group, surveys what is out there, and reports back what deserves the group's attention; the group makes the decision. The discovery skill does the same for a reader: it surveys new literature, brings back a screened shortlist with a reason for each paper, and you decide what to keep.

> [!NOTE]
> **Unofficial project.** Not affiliated with, endorsed by, or supported by ReadCube, Digital Science, Scite, OpenAlex, or Research Solutions. Every library mutation goes through `readcube-mcp`; the read-only discovery collector (`dimensions-pilot.ts`) signs in with your ReadCube account via 1Password CLI and calls `services.readcube.com` and `sync.readcube.com`, which are unpublished web endpoints that can change without notice. You are responsible for checking that your use of each service complies with its terms of service.

## Install

Install **[readcube-mcp](https://github.com/mlgill/readcube-mcp)** first, then `literature-scout`. Installing registers the three skills and contacts no external service. Start a new session afterward.

**Claude Code:**

```bash
claude plugin marketplace add https://github.com/mlgill/readcube-mcp.git
claude plugin install readcube@readcube-mcp
claude plugin marketplace add https://github.com/mlgill/literature-scout.git
claude plugin install literature-scout@literature-scout
```

**Codex:**

```bash
codex plugin marketplace add mlgill/readcube-mcp
codex plugin add readcube@readcube-mcp
codex plugin marketplace add mlgill/literature-scout
codex plugin add literature-scout@literature-scout
```

**Antigravity** (from local checkouts):

```bash
agy plugin install ../readcube-mcp/plugins/readcube
agy plugin install ./plugins/literature-scout
```

## The three skills

```mermaid
flowchart TD
    subgraph Collect["1. Candidate Collection (read-only)"]
        S1["ReadCube topic search + list/tag seeds (seed-lists.mjs)"]
        S2["Optional Scite citations & recommendations"]
    end
    S1 --> D["Deduplicate by DOI / arXiv ID against ReadCube library + append-only history"]
    S2 --> D
    H[("Durable State: wx JSON files or restricted PocketBase")] <--> D
    D --> R["Agent screens abstracts & publication dates -> shortlist with per-paper rationale"]
    R -->|"Review-only request"| Z["Stop with zero library writes"]
    R -->|"Approved intake run"| P["intake-workflow.mjs plan (network_writes: false, purchase_allowed: false)"]
    P --> W["Write outcome_unknown checkpoint -> readcube-mcp preview_* / confirm_*"]
    W --> M["readcube-metadata-repair (OpenAlex -> Scite -> main PDF) + topic tags"]
    M --> B["readcube-research-brief: brief.mjs validates evidence JSON & renders brief.html"]
```

**`readcube-discovery-intake`** ([SKILL.md](plugins/literature-scout/skills/readcube-discovery-intake/SKILL.md)). Ask it to screen new papers on your topics, on a one-off topic, or to save specific papers. It collects candidates, groups them by DOI and arXiv ID, checks them against your current library and history, and annotates matches with your recorded feedback; the agent then reads abstracts, verifies first-publication dates and selects papers with a reason each. On a requested intake run it imports the selected papers, tags each `reading-list`, attaches open-access main PDFs, repairs metadata and adds existing topic tags. It writes new private files only (prepared candidates, plan, run receipt), appends history events, and changes ReadCube only through the `readcube` plugin's preview and confirm tools. It never imports on a review-only request, schedules runs, deletes papers, removes the `reading-list` tag, or fetches supplements unless asked.

**`readcube-metadata-repair`** ([SKILL.md](plugins/literature-scout/skills/readcube-metadata-repair/SKILL.md)). Ask it to verify or fill the metadata of records you select. It checks authors, title, venue, year, abstract and DOI against OpenAlex, then Scite, then the paper's main PDF, stopping when the fields are resolved, and leaves a field empty rather than guessing. It writes through `repair-metadata` and `repair-record-fields` previews and keeps the original record, preview and receipt privately. It never extends to the whole library, imports, merges records, replaces files or buys anything.

**`readcube-research-brief`** ([SKILL.md](plugins/literature-scout/skills/readcube-research-brief/SKILL.md)). Ask it a research question about a list, tag, smart list or set of records, about newly found papers, or both. The agent gathers evidence and writes request and evidence JSON; [`brief.mjs`](plugins/literature-scout/skills/readcube-research-brief/references/contract-and-cli.md) validates them and renders `brief.html`, `brief.txt`, `brief.json` and `manifest.json` into a new directory. It never discovers or imports for an existing-only request. A purchase needs `purchasing.mode: "authorized"` with the authorization recorded in the request, and the evidence validator rejects a recorded purchase above the request's limits.

They compose: after each verified save, discovery runs metadata repair and then topic tagging on that record; a brief over new papers reuses discovery's collection and duplicate checks. See [composable workflows](plugins/literature-scout/skills/readcube-discovery-intake/references/composable-workflows.md).

## What it needs

| Dependency | Needed | Used for | Without it |
| --- | --- | --- | --- |
| [`readcube` plugin](https://github.com/mlgill/readcube-mcp) (marketplace `readcube-mcp`) | Required by all three skills | Every library read and guarded write, plus its download, figure and OCR helpers. | The skills cannot read or change your library. |
| Papers by ReadCube account | Required | Your library; the collector signs in with the same login. | Nothing to screen against or save to. |
| [1Password CLI](https://developer.1password.com/docs/cli/) and a [service account](https://developer.1password.com/docs/service-accounts/) token in the macOS Keychain | Required for steps that read a credential | Reading your ReadCube login, Scite key and PocketBase account. | The collector, the Scite script and the PocketBase client stop. |
| ReadCube article search (the skill and the collector's output call this Dimensions search) | Required for discovery | One search per configured topic within the discovery window. | No new candidates. No separate Dimensions account is used. |
| ReadCube recommendations | Optional, per topic | Recommendations seeded from a ReadCube list you name, or from a tag: the skill keeps a managed list of the tag's papers for this ([seed lists from tags](plugins/literature-scout/skills/readcube-discovery-intake/references/local-collector.md#seed-lists-from-tags)). | Only the topic search runs, and the run summary names the topic. |
| Scite API key | Optional | Papers citing seed papers you choose, or Scite recommendations; second metadata source. | No citation-based candidates; metadata repair skips Scite. |
| OpenAlex | Optional | First metadata-repair source; no credential. | Metadata repair skips OpenAlex. |
| Article Galaxy MCP server in your agent host ([notes](plugins/literature-scout/skills/readcube-discovery-intake/references/service-connections.md)) | Optional | Availability, rights and price lookups. | No lookups. Papers that are not open access are saved with the PDF pending either way. |
| PocketBase 0.40.4 (the build pinned in [`runtime-lock.json`](plugins/literature-scout/pocketbase-pilot/runtime-lock.json); the committed pin is macOS arm64) | Optional | Review, profile and download history behind a restricted account. | History is kept in local JSON files, with fewer checkpoints ([details](#optional-the-pocketbase-service)). |
| Kopia and an S3-compatible bucket | Optional, with PocketBase | Encrypted, versioned backups. | Stopped local copies only. |
| An HTTPS route to the service | Optional, with PocketBase | Using one service from a second computer. | The service is usable only on its own computer. |
| Nitro PDF Pro and Poppler `pdftotext` | Optional | OCR of scanned PDFs before upload. | Scanned PDFs are not made searchable; the skill reports the gap. |
| Node.js 22.18 or later | Required | Every script. Node runs the TypeScript collector directly by stripping its type annotations; its cookie library (`tough-cookie` and its dependency `tldts`) is copied into the plugin, so there is no `npm` step. | — |
| Python 3.11 or later with [`uv`](https://docs.astral.sh/uv/) | Optional | The lexical ranking helper and the Python tests. | No ranking helper. |
| Playwright Chromium (`npx playwright install chromium` after `npm ci`) | Development only | The browser test of a rendered brief. | That test skips. |

The research brief renderer uses only Node built-ins and writes HTML that you print from a browser.

## Trying it without accounts

With a clone, Node.js 22.18 or later and no ReadCube, Scite or 1Password account, you can run these from the repository root.

The research brief renderer on its bundled examples. The last command writes `brief.html`, `brief.txt`, `brief.json` and `manifest.json` to a new directory and prints its path; open `brief.html` in a browser:

```sh
cd plugins/literature-scout/skills/readcube-research-brief
node scripts/brief.mjs validate-request --request assets/example-request.json
node scripts/brief.mjs validate-evidence --request assets/example-request.json --evidence assets/example-evidence.json
node scripts/brief.mjs render --request assets/example-request.json --evidence assets/example-evidence.json --out "$(mktemp -d)/brief-example"
```

The test suites (the Python suite needs `uv`; see [Development](#development) for what the Node suite skips):

```sh
npm ci
npx playwright install chromium
npm test
npm run test:python
```

The settings check on the template. It exits with status 1 and names the ten settings that still hold placeholders; if the 1Password CLI is not at the template's `/opt/homebrew/bin/op`, it also prints `credential_executable_unavailable: credential_reader.op_binary` (and `security_binary` where `/usr/bin/security` does not exist, as on Linux):

```sh
node plugins/literature-scout/skills/readcube-discovery-intake/scripts/check-settings.mjs "$PWD/plugins/literature-scout/skills/readcube-discovery-intake/workflow-settings.example.json"
```

Discovery, saving to a library and metadata repair cannot run without accounts: the collector signs in to ReadCube with a login read through 1Password, and every library read and write goes through the `readcube` plugin and your ReadCube account. A settings file cannot reach `"status":"verified"` unless `credential_reader.op_binary` and `credential_reader.security_binary` name executable files. The check does not run them, but without the 1Password CLI installed at the configured path it reports `credential_executable_unavailable`.

## Operating systems

The project is developed and fully tested on macOS. CI runs the test suite on Linux (Ubuntu), where the parts that do not require macOS should run but have had no use beyond the tests; the macOS-only tests are skipped there. Windows is untested.

In practice a deployment needs a Mac: every step that reads a credential (so every discovery run), the PocketBase service and its backups, and OCR require macOS. What runs on Linux is the intake coordinator with `files` storage, the research brief renderer, the LAN proxy, and the Python ranking helper and feed collector.

| Part | Requires macOS | Reason in the code |
| --- | --- | --- |
| Credential reads: the discovery collector, the Scite script, the PocketBase client and Kopia backups | Yes | [`onepassword-reader.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/onepassword-reader.mjs) reads the 1Password service account token from the macOS Keychain with `security find-generic-password`. |
| The PocketBase service scripts: setup, backup, restore checks, Kopia backups, the LAN proxy installer and `npm run verify` | Yes | They manage launchd jobs with `launchctl` or read launchd property lists with `plutil`. `npm run verify` fails on any skipped test, and the macOS-only tests skip on other systems. |
| OCR of scanned PDFs | Yes | It runs through the `readcube` plugin's `nitro-ocr` helper, which requires macOS and Nitro PDF Pro. |
| The intake coordinator with `files` storage, the research brief renderer, the LAN proxy itself, and the Python ranking helper and feed collector | No | No macOS command or platform check; their tests run in the Linux CI job. |
| Metadata repair | No code in this repository | The skill has no script here; it works through the `readcube` plugin and the agent's tools. Direct Scite API calls read the key with the credential reader above, which requires macOS. |

The pinned PocketBase build is a setting, not a macOS requirement: [`runtime-lock.json`](plugins/literature-scout/pocketbase-pilot/runtime-lock.json) names the platform, architecture, archive and checksums the setup script checks, and the committed file pins the darwin arm64 build. Linux support is tracked in [#19](https://github.com/mlgill/literature-scout/issues/19).

## Plugin location and standalone copy

### Where the installed plugin lives

Each client copies the plugin into a directory it manages under its own configuration directory and may replace that copy when the plugin is updated. Neither client documents a fixed path for it, so look it up instead of typing one: ask the agent for the path of the `readcube-discovery-intake` skill's `SKILL.md`, or search the two clients' configuration directories:

```sh
find ~/.claude ~/.codex -path '*/skills/readcube-discovery-intake/SKILL.md' 2>/dev/null
```

The directory holding that `SKILL.md` is the discovery skill's directory; the plugin's directory is two levels above it. Look it up again after an update. Because the client may replace the copy, keep your settings file outside it and name it with `READCUBE_WORKFLOW_SETTINGS`.

### Optional: a standalone copy of the discovery skill

[`scripts/install-discovery-skill.mjs`](plugins/literature-scout/scripts/install-discovery-skill.mjs), run from a clone, copies the discovery skill to a directory you choose, writes your settings file beside it as `workflow-settings.json`, records the hash of every file in `installation-manifest.json`, and moves any earlier copy to a new backup path. The marketplace install is enough unless one of these applies:

- You run the PocketBase service. Its `deployment.json` names this copy's directory and settings file (`skill_directory` and `settings`), and the service backup includes them.
- You use the service from a second computer. `remote-client.mjs` checks this copy's manifest and settings.
- You want the settings file fixed beside the skill instead of named by `READCUBE_WORKFLOW_SETTINGS`.

If you put the copy in a directory your client loads skills from while the plugin is also installed, the client has two skills with the same name; keep one. [Installation](plugins/literature-scout/skills/readcube-discovery-intake/references/installation.md) gives the command and the private backup directory it requires.

## Set up a first discovery run

### Settings

Copy [`workflow-settings.example.json`](plugins/literature-scout/skills/readcube-discovery-intake/workflow-settings.example.json) to a private location outside the repository and replace every value. This file is the template for a new setup. The values that identify your computer and accounts (state paths, the Keychain entry name, 1Password IDs) hold a `REPLACE_WITH_…` or `/ABSOLUTE_PRIVATE_STATE` marker, and the settings check below names any you leave. The other values, such as the two example topics and the `op` path, are working examples for you to review. A missing value is an error, never a default. To start without the PocketBase service, set `workflow_state.storage` to `{"backend": "files"}`.

[`config/example-mac/`](plugins/literature-scout/config/example-mac/README.md) is a filled-in sample of all four files for a Mac that also hosts the PocketBase service: it shows how `workflow.json`, `deployment.json`, `provision.json` and `lan-proxy.json` fit together, and `verify-machine-config.mjs` checks that they agree. Its values are well-formed examples (`/Users/example/...` paths, example vault IDs), so the settings check cannot tell when one is left unchanged; if you start from it, replace each value yourself.

To turn off an optional source, set a topic's `list` and `seed_tag` to `null` and pass `TOPIC=none` to the collector (no recommendations; the run summary reports the topic as not configured) or remove `scite` or `openalex` from `composition.metadata.source_order`; set `composition.processing.ocr` to `"skip"` without OCR. The settings check below still requires the `scite_recommendations` fields.

| Key | Meaning |
| --- | --- |
| `topic_vocabulary_path` | The topic tag definitions used after each save, relative to the discovery skill directory or absolute. The bundled file is an example. |
| `discovery.lookback_months` | How far back from the run date a paper's first publication may be. |
| `composition.collector` | Your topics, each a name, a search `query`, and its recommendation seed: `list`, an ordinary ReadCube list you keep, or `seed_tag`, a tag whose papers the skill copies into a managed list before each run. Both keys are required; set the unused one, or both, to `null`. Setting both is an error. Plus page size (at most 100) and page count. |
| `composition.processing` | Whether a save also does metadata repair, main PDF, OCR (`if_needed` or `skip`), topic tags and supplements. |
| `composition.metadata` | Which fields metadata repair checks and the order of sources (`openalex`, `scite`, `main_pdf`). |
| `composition.destination` | The intake tag, which must be `reading-list`, and an optional ordinary ReadCube list to add saved papers to. |
| `composition.reuse_preferences`, `desired_count`, `maintenance` | Whether your recorded feedback informs screening; a target number of papers or `null`; batch size and snapshot age for library cleanup. |
| `credential_reader` | Absolute paths to `op` and `security`, and `keychain_service`: the name you chose for the Keychain entry that holds the 1Password service account token. There is no built-in name. |
| `downloads` | A private directory for download history and the download methods allowed, with desktop control last. |
| `workflow_state` | Storage: `{"backend": "files"}` with no other field, or `pocketbase` with its URL and account reference. Also private paths for the interest profile, history, run receipts and an accepted starting set. |
| `intake`, `acquisition` | The intake planner runs only with the example's values: on a requested run, import open-access papers and attach their PDFs, save others with the PDF pending, `allow_paid_acquisition: false`, `require_purchase_confirmation: true`. |
| `scite_recommendations` | The 1Password reference of your Scite key. |

The interest profile can start empty: `{"schema_version": 1, "feedback": [], "themes": []}`. [Coordinated intake](plugins/literature-scout/skills/readcube-discovery-intake/references/coordinated-intake.md) describes the profile, history and run files.

### Credentials

Settings hold 1Password references (26-character vault and item IDs), never secrets. Store your ReadCube login and, if you use Scite, your Scite key as 1Password items readable by a 1Password service account. [`onepassword-reader.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/onepassword-reader.mjs) reads the service account token from the macOS Keychain with `security`, then runs `op read` on each reference; it has no prompt fallback. Choose a name for the Keychain entry, set it as `credential_reader.keychain_service`, and create the entry with the command below; `-w` last makes `security` prompt for the token, so it stays out of your shell history:

```sh
security add-generic-password -a "$USER" -s <name> -w
```

The `readcube` plugin's `keychainServiceName` reads the same kind of entry, so both plugins can use one name. Without a name, the reader stops with `credential_setting_missing: credential_reader.keychain_service` before running any command; if the entry cannot be read, it stops with `credential_read_unavailable: credential_reader.keychain_service`. The reader passes the token only to the `op` process, with an allowlist of environment variables, and keeps values in memory.

The collector takes the ReadCube Login item ID (`ITEM_REF`) and its vault ID (`VAULT_REF`) as separate command-line arguments, not settings keys. Obtain the two 26-character IDs from an approved private reference note or authorized 1Password item metadata; keep only the IDs in that private note outside the settings file. Do not substitute the Scite or PocketBase references or put login values in the command. Obtain `LIBRARY_ID` at run time from the `readcube` plugin’s live MCP library list, selecting the personal library (My Papers; its provider name can be null). Both the [configured-topic command](plugins/literature-scout/skills/readcube-discovery-intake/references/local-collector.md) and the [request command](plugins/literature-scout/skills/readcube-discovery-intake/references/composable-workflows.md#one-off-discovery-and-additions) require these inputs.

### Check, then run

The discovery scripts read the file named by `READCUBE_WORKFLOW_SETTINGS`, or else `workflow-settings.json` beside the skill's `SKILL.md`. Export the variable in the shell you start the agent from. Then check the file from the discovery skill's directory ([found as above](#where-the-installed-plugin-lives) for the installed plugin, or `plugins/literature-scout/skills/readcube-discovery-intake` in a clone):

```sh
export READCUBE_WORKFLOW_SETTINGS=/absolute/path/to/workflow-settings.json
node scripts/check-settings.mjs "$READCUBE_WORKFLOW_SETTINGS"
```

[`check-settings.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/check-settings.mjs) checks the schema (keys, types and value formats such as absolute paths and 26-character 1Password IDs), the storage backend, that the topic vocabulary file loads, that the `op` and `security` paths are executable files, and that no value still holds one of the template's placeholder markers (`REPLACE_WITH` or `ABSOLUTE_PRIVATE_STATE`). It does not recognize other sample values: a copy of `config/example-mac/workflow.json` passes with its `/Users/example` paths and example vault IDs unchanged. It does not check that state paths exist or that 1Password references resolve. It prints one JSON line with `"status":"verified"`, or one line per kind of problem naming each setting, for example `placeholder_not_replaced: downloads.history, workflow_state.profile`. It runs neither executable, reads no credential and contacts nothing. The standalone installer (`install-discovery-skill.mjs`) and the remote-client check run the same check.

Then ask the agent, for example: "Screen this week's new papers on my research interests without importing anything." A review-only request makes no library changes.

### Optional: the PocketBase service

The service stores the interest profile, the immutable intake and download history, and the evidence each event is bound to, in collections whose API rules are all `null`, so ordinary API clients can neither read nor write them. A restricted workflow account can call only three routes: snapshot, append and profile update. ReadCube remains the store for papers, tags and attachments; run receipts and downloaded PDFs stay in private files.

With `"files"` instead, the coordinator keeps history as JSON files and records a checkpoint before an import and a `saved` event after it, but refuses the per-step checkpoints for tagging and attaching that follow an import (`continuation_requires_pocketbase`). Profile updates through `workflow-state.mjs` and the remote-client check also require PocketBase.

[REPRODUCING.md](plugins/literature-scout/pocketbase-pilot/REPRODUCING.md) covers creating a database from an import manifest (`deployment.mjs init-copy`), creating the administrator and workflow accounts, registering the launchd job, backing up a running service (`backup-service.mjs`) and restoring to an isolated copy first. [BACKUPS.md](plugins/literature-scout/pocketbase-pilot/BACKUPS.md) covers encrypted Kopia backups. [The service README](plugins/literature-scout/pocketbase-pilot/README.md) describes access and credentials.

## How it avoids doing damage

- **Saves are previewed, then confirmed.** The coordinator [`intake-workflow.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/intake-workflow.mjs) never calls ReadCube; its plan is a list of tasks marked `network_writes: false`. The agent carries out each through the `readcube` plugin's preview and confirm tools, which re-read the targets before writing ([readcube-mcp](https://github.com/mlgill/readcube-mcp#how-it-protects-the-library)). Before each write the agent records an `outcome_unknown` checkpoint. At the next preparation, a paper with an unresolved checkpoint is marked `reconcile_before_write` and the planner holds it instead of planning another save, as it does for papers already in the library or saved before.
- **History is append-only.** In `files` mode each event is written to a new file opened with `wx`, so an existing file is never replaced. In PocketBase every collection's API rules are `null` ([migration](plugins/literature-scout/pocketbase-pilot/pb_migrations/1700000005_create_workflow_access.js)); an append must name the current history and profile versions, and re-sending an event ID with different content fails with `immutable_event_conflict` ([`workflow.js`](plugins/literature-scout/pocketbase-pilot/pb_hooks/lib/workflow.js)).
- **Downloads never overwrite.** Download-history events are new `wx` files or PocketBase appends ([`download-history.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/download-history.mjs)). The downloader in the `readcube` plugin writes each attempt to a new directory ([download routing](plugins/literature-scout/skills/readcube-discovery-intake/references/download-routing.md)). The brief renderer refuses an existing output directory, and the installer refuses an existing backup path.
- **Purchases are never placed.** The planner refuses to run unless `acquisition.allow_paid_acquisition` is `false` and `require_purchase_confirmation` is `true`, and marks every task `purchase_allowed: false`. No script in this repository calls an ordering service; the hosts the code contacts are ReadCube, Scite, and arXiv and bioRxiv in the historical feed collector `discovery-feeds.py`.

## Development

```sh
npm ci
npx playwright install chromium
npm test
npm run test:python
npm run format:check
```

`npm run format` rewrites the JavaScript, TypeScript and Python sources with Prettier and `ruff format` (line width 120; the ruff version is pinned in `package.json`); `npm run format:check` fails if any file would change. The two formatting commits are listed in `.git-blame-ignore-revs`; run `git config blame.ignoreRevsFile .git-blame-ignore-revs` to skip them in `git blame`.

`npm test` runs every `*.test.mjs` and `*.test.ts` file with `node --test`; it needs no credentials and uses no live service. On a Mac it also runs the macOS-only tests in `*.macos.test.mjs` files, which drive the LAN proxy installer's launchd handling with `launchctl` replaced by a fake; on other systems it reports them as skipped (`not run: needs macOS`). CI runs only on Linux, so run `npm test` on a Mac before merging a change to the service scripts. Without a PocketBase binary or Kopia it reports those tests as skipped (`not run: missing PocketBase binary`, set `READCUBE_TEST_POCKETBASE_BINARY`; `not run: missing Kopia binary`, set `READCUBE_KOPIA_TEST_BINARY`), and without Playwright's Chromium it skips the browser test (`not run: missing Playwright Chromium`). On a Mac with Chromium installed and neither PocketBase nor Kopia, expect 11 skipped tests: 10 need PocketBase and 1 needs Kopia. Without Chromium, expect 12. On Linux, the 5 macOS-only tests are skipped as well.

`npm run verify` is the full gate and fails on any skipped test. It takes the pinned PocketBase binary and a new output directory, and reads the Kopia binary from the environment:

```sh
READCUBE_KOPIA_TEST_BINARY=ABS_KOPIA_BINARY npm run verify -- ABS_PINNED_BINARY NEW_PRIVATE_VERIFICATION_DIRECTORY
```

[REPRODUCING.md](plugins/literature-scout/pocketbase-pilot/REPRODUCING.md#tests-and-acceptance) lists what it needs.

## License

Source-available under [CC BY-NC-SA 4.0](LICENSE): you may use, adapt and share it for noncommercial purposes, with attribution, under the same license. It is not open source, because the license forbids commercial use. The cookie library copied under the discovery skill's [`scripts/vendor/`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/vendor/) is third-party code under its own licenses: `tough-cookie` under BSD-3-Clause and `tldts` under MIT. Changes are listed in [CHANGELOG.md](CHANGELOG.md).
