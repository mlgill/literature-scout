# literature-scout

Agent skills for Claude Code and Codex that find new research papers on topics you configure, screen them against the papers you have already reviewed and the feedback you gave, save the relevant ones to a Papers by ReadCube library, and write printable, source-grounded evidence briefs. A third skill checks and fills bibliographic metadata on records you select. A small local service built on PocketBase can keep the record of what was reviewed and saved; without it, that record is kept in local JSON files.

Every change to your library goes through the `readcube` plugin from [readcube-mcp](https://github.com/mlgill/readcube-mcp), which you install first. So does every library read except the discovery collector's: [`scripts/dimensions-pilot.ts`](scripts/dimensions-pilot.ts) is read-only and signs in with your ReadCube login to make the same web requests the ReadCube web app makes (`services.readcube.com`, `sync.readcube.com`). That interface is not a published API and can change without notice.

To use it you need Claude Code or Codex, a Papers by ReadCube account, 1Password, and a Mac for every step that reads a credential ([details](#what-it-needs)). This is an unofficial project, not affiliated with ReadCube, Digital Science, Scite, OpenAlex or Research Solutions.

## Why "literature-scout"

A scout goes ahead of a group, surveys what is out there, and reports back what deserves the group's attention; the group makes the decision. The discovery skill does the same for a reader: it surveys new literature, brings back a screened shortlist with a reason for each paper, and you decide what to keep.

## What it needs

| Dependency | Needed | Used for | Without it |
| --- | --- | --- | --- |
| [`readcube` plugin](https://github.com/mlgill/readcube-mcp) (marketplace `readcube-mcp`) | Required by all three skills | The MCP tools for every library read and guarded write (`get_paper`, `search_library`, DOI import, `add-tags`, attachment, `repair-metadata`, `repair-record-fields`); its `readcube-research-workflows` skill; the downloader, download recovery, figure extraction and OCR helpers in its `dist/` | The skills cannot read or change your library. The brief renderer still validates and renders JSON you supply. |
| Papers by ReadCube account | Required | Your library; the collector signs in with the same login | Nothing to screen against or save to. |
| [1Password CLI](https://developer.1password.com/docs/cli/) and a 1Password [service account](https://developer.1password.com/docs/service-accounts/) token in the macOS Keychain | Required for every step that reads a credential: the collector, the Scite script, the PocketBase client | [`onepassword-reader.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/onepassword-reader.mjs) reads the token with `security` from the entry `readcube-vault-reader`, then runs `op read` on a reference from your settings | Those steps stop. There is no prompt fallback. |
| Dimensions topic search, through ReadCube's article search | Required for discovery | One search per configured topic, limited to the discovery window | No new candidates. No separate Dimensions account is used. |
| ReadCube list recommendations | Optional, per topic | Recommendations from a ReadCube list you name for that topic | Set the topic's `list` to `null`; its topic search still runs. |
| Scite API key | Optional | [`scite-discovery.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/scite-discovery.mjs): papers citing seed papers you choose (Scite's MCP endpoint) or Scite's recommendations (its API); second source for metadata repair | No citation-based candidates. Remove `scite` from `composition.metadata.source_order`. The full settings validator still requires the `scite_recommendations` reference fields. |
| OpenAlex | Optional | First source for metadata repair; no credential | Remove `openalex` from `composition.metadata.source_order`. |
| Article Galaxy MCP server, configured in your agent host ([setup notes](plugins/literature-scout/skills/readcube-discovery-intake/references/service-connections.md)) | Optional | Availability, rights and price lookups for papers that are not open access | No lookups. What is saved does not change: the intake planner runs only with purchases disabled, so such papers are saved with the PDF pending either way. |
| PocketBase 0.40.4, macOS arm64 ([pinned](plugins/literature-scout/pocketbase-pilot/runtime-lock.json)) | Optional | Review history, interest profile and download history behind a restricted account, with version-checked appends | Set `workflow_state.storage.backend` to `"files"`; see [the service](#optional-the-pocketbase-service) for what that loses. |
| Kopia and an S3-compatible bucket | Optional, with PocketBase | Encrypted, versioned backups of the stopped database | Stopped local copies with `backup-service.mjs` only. |
| An HTTPS route to the service (the service README uses Tailscale Serve) | Optional, with PocketBase | Using one service from a second computer | The service is usable only on its own computer: the client accepts plain HTTP only for loopback addresses. |
| Nitro PDF Pro and Poppler `pdftotext` | Optional | OCR of scanned PDFs before upload, through the `readcube` plugin's helper | Scanned PDFs are not made searchable; the skill reports the gap. `composition.processing.ocr` can be `"skip"`. |
| Node.js 22.18 or later, and `npm ci` in a clone of this repository | Required | Every script; the collector runs from the repository root and imports `tough-cookie` | — |
| Python 3.11 or later with [`uv`](https://docs.astral.sh/uv/) | Optional | The lexical ranking helper `discovery-rank.py` and the Python tests | No ranking helper; the skill treats it as optional. |
| Playwright Chromium | Development only | The browser test of a rendered brief | That test skips. |

The research brief renderer uses only Node built-ins and writes HTML that you print from a browser.

macOS only: the credential reader (it calls `/usr/bin/security`), the PocketBase service and its backup and proxy scripts (they manage launchd jobs with `launchctl`; the pinned binary is darwin arm64), and OCR (Nitro PDF Pro).

## Install

Install the `readcube` plugin, then this one. Claude Code:

```sh
claude plugin marketplace add mlgill/readcube-mcp
claude plugin install readcube@readcube-mcp
claude plugin marketplace add mlgill/literature-scout
claude plugin install literature-scout@literature-scout
```

Codex:

```sh
codex plugin marketplace add mlgill/readcube-mcp
codex plugin add readcube@readcube-mcp
codex plugin marketplace add mlgill/literature-scout
codex plugin add literature-scout@literature-scout
```

The marketplace `literature-scout` is defined in [`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json) and [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json). The plugin installs three skills and no MCP server. Start a new session afterward. Installing contacts no literature service.

Discovery also needs a clone, because the collector is outside the plugin directory:

```sh
git clone https://github.com/mlgill/literature-scout.git
cd literature-scout
npm ci
```

## Set up a first discovery run

### Settings

Copy [`workflow-settings.example.json`](plugins/literature-scout/skills/readcube-discovery-intake/workflow-settings.example.json) to a private location outside the repository and replace every value. A missing value is an error, never a default. To start without the PocketBase service, set `workflow_state.storage` to `{"backend": "files"}`. [`config/example-mac/`](plugins/literature-scout/config/example-mac/README.md) holds a complete configuration for a Mac that also hosts the service.

| Key | Meaning |
| --- | --- |
| `topic_vocabulary_path` | The topic tag definitions used after each save, relative to the discovery skill directory or absolute. The bundled file is an example. |
| `discovery.lookback_months` | How far back from the run date a paper's first publication may be. |
| `composition.collector` | Your topics, each a name, a search `query` and an optional ReadCube `list` for recommendations, plus page size (at most 100) and page count. |
| `composition.processing` | Whether a save also does metadata repair, main PDF, OCR (`if_needed` or `skip`), topic tags and supplements. |
| `composition.metadata` | Which fields metadata repair checks and the order of sources (`openalex`, `scite`, `main_pdf`). |
| `composition.destination` | The intake tag, which must be `reading-list`, and an optional ordinary ReadCube list to add saved papers to. |
| `composition.reuse_preferences`, `desired_count`, `maintenance` | Whether your recorded feedback informs screening; a target number of papers or `null`; batch size and snapshot age for library cleanup. |
| `credential_reader` | Absolute paths to `op` and `security`, and the Keychain entry name; the settings validator accepts only `readcube-vault-reader`. |
| `downloads` | A private directory for download history and the download methods allowed, with desktop control last. |
| `workflow_state` | Storage backend (`files` or `pocketbase` with its URL and account reference) and private paths for the interest profile, history, run receipts and an accepted starting set. |
| `intake`, `acquisition` | The intake planner runs only with the example's values: on a requested run, import open-access papers and attach their PDFs, save others with the PDF pending, `allow_paid_acquisition: false`, `require_purchase_confirmation: true`. |
| `scite_recommendations` | The 1Password reference of your Scite key. |

The interest profile can start empty: `{"schema_version": 1, "feedback": [], "themes": []}`. [Coordinated intake](plugins/literature-scout/skills/readcube-discovery-intake/references/coordinated-intake.md) describes the profile, history and run files.

### Credentials

Settings hold 1Password references (26-character vault and item IDs), never secrets. Store your ReadCube login and, if you use Scite, your Scite key as 1Password items readable by the service account. Store the service account token in the Keychain; `-w` last makes `security` prompt for it, so it stays out of your shell history:

```sh
security add-generic-password -a "$USER" -s readcube-vault-reader -w
```

The reader passes the token only to the `op` process, with an allowlist of environment variables, and keeps values in memory. The `readcube` plugin's `connect_readcube` accepts the same entry name.

### Check, then run

The discovery scripts read the file named by `READCUBE_WORKFLOW_SETTINGS`, or else `workflow-settings.json` beside the skill's `SKILL.md`. Export the variable in the shell you start the agent from. From the clone, resolve a discovery request; this reads no credentials and contacts nothing:

```sh
export READCUBE_WORKFLOW_SETTINGS=/absolute/path/to/workflow-settings.json
echo '{"kind":"discovery"}' > /absolute/private/request.json
node plugins/literature-scout/skills/readcube-discovery-intake/scripts/workflow-request.mjs /absolute/private/request.json "$(date +%F)" /absolute/private/resolved.json
```

It prints `workflow_request_verified_no_provider_writes` and writes the window and topics a run would use. It checks the discovery and composition settings only. [`install-discovery-skill.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/references/installation.md), which installs a standalone copy of the skill with its own settings file, also checks storage, the vocabulary and the credential reader, and names every placeholder you left in.

Then ask the agent, for example: "Screen this week's new papers on my research interests without importing anything." A review-only request makes no library changes.

### Optional: the PocketBase service

The service stores the interest profile, the immutable intake and download history, and the evidence each event is bound to, in collections whose API rules are all `null`, so ordinary API clients can neither read nor write them. A restricted workflow account can call only three routes: snapshot, append and profile update. ReadCube remains the store for papers, tags and attachments; run receipts and downloaded PDFs stay in private files.

With `"files"` instead, the coordinator keeps history as JSON files and records a checkpoint before an import and a `saved` event after it, but refuses the per-step checkpoints for tagging and attaching that follow an import (`continuation_requires_pocketbase`). Profile updates through `workflow-state.mjs` and the remote-client check also require PocketBase.

[REPRODUCING.md](plugins/literature-scout/pocketbase-pilot/REPRODUCING.md) covers creating a database from an import manifest (`deployment.mjs init-copy`), creating the administrator and workflow accounts, registering the launchd job, backing up a running service (`backup-service.mjs`) and restoring to an isolated copy first. [BACKUPS.md](plugins/literature-scout/pocketbase-pilot/BACKUPS.md) covers encrypted Kopia backups. [The service README](plugins/literature-scout/pocketbase-pilot/README.md) describes access and credentials.

## The three skills

**`readcube-discovery-intake`** ([SKILL.md](plugins/literature-scout/skills/readcube-discovery-intake/SKILL.md)). Ask it to screen new papers on your topics, on a one-off topic, or to save specific papers. It collects candidates, groups them by DOI and arXiv ID, checks them against your current library and history, and annotates matches with your recorded feedback; the agent then reads abstracts, verifies first-publication dates and selects papers with a reason each. On a requested intake run it imports the selected papers, tags each `reading-list`, attaches open-access main PDFs, repairs metadata and adds existing topic tags. It writes new private files only (prepared candidates, plan, run receipt), appends history events, and changes ReadCube only through the `readcube` plugin's preview and confirm tools. It never imports on a review-only request, schedules runs, deletes papers, removes the `reading-list` tag, or fetches supplements unless asked.

**`readcube-metadata-repair`** ([SKILL.md](plugins/literature-scout/skills/readcube-metadata-repair/SKILL.md)). Ask it to verify or fill the metadata of records you select. It checks authors, title, venue, year, abstract and DOI against OpenAlex, then Scite, then the paper's main PDF, stopping when the fields are resolved, and leaves a field empty rather than guessing. It writes through `repair-metadata` and `repair-record-fields` previews and keeps the original record, preview and receipt privately. It never extends to the whole library, imports, merges records, replaces files or buys anything.

**`readcube-research-brief`** ([SKILL.md](plugins/literature-scout/skills/readcube-research-brief/SKILL.md)). Ask it a research question about a list, tag, smart list or set of records, about newly found papers, or both. The agent gathers evidence and writes request and evidence JSON; [`brief.mjs`](plugins/literature-scout/skills/readcube-research-brief/references/contract-and-cli.md) validates them and renders `brief.html`, `brief.txt`, `brief.json` and `manifest.json` into a new directory. It never discovers or imports for an existing-only request. A purchase needs `purchasing.mode: "authorized"` with the authorization recorded in the request, and the evidence validator rejects a recorded purchase above the request's limits.

They compose: after each verified save, discovery runs metadata repair and then topic tagging on that record; a brief over new papers reuses discovery's collection and duplicate checks. See [composable workflows](plugins/literature-scout/skills/readcube-discovery-intake/references/composable-workflows.md).

## How it avoids doing damage

- **Saves are previewed, then confirmed.** The coordinator [`intake-workflow.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/intake-workflow.mjs) never calls ReadCube; its plan is a list of tasks marked `network_writes: false`. The agent carries out each through the `readcube` plugin's preview and confirm tools, which re-read the targets before writing ([readcube-mcp](https://github.com/mlgill/readcube-mcp#how-it-protects-the-library)). Before each write the agent records an `outcome_unknown` checkpoint. At the next preparation, a paper with an unresolved checkpoint is marked `reconcile_before_write` and the planner holds it instead of planning another save, as it does for papers already in the library or saved before.
- **History is append-only.** In `files` mode each event is written to a new file opened with `wx`, so an existing file is never replaced. In PocketBase every collection's API rules are `null` ([migration](plugins/literature-scout/pocketbase-pilot/pb_migrations/1700000005_create_workflow_access.js)); an append must name the current history and profile versions, and re-sending an event ID with different content fails with `immutable_event_conflict` ([`workflow.js`](plugins/literature-scout/pocketbase-pilot/pb_hooks/lib/workflow.js)).
- **Downloads never overwrite.** Download-history events are new `wx` files or PocketBase appends ([`download-history.mjs`](plugins/literature-scout/skills/readcube-discovery-intake/scripts/download-history.mjs)). The downloader in the `readcube` plugin writes each attempt to a new directory ([download routing](plugins/literature-scout/skills/readcube-discovery-intake/references/download-routing.md)). The brief renderer refuses an existing output directory, and the installer refuses an existing backup path.
- **Purchases are never placed.** The planner refuses to run unless `acquisition.allow_paid_acquisition` is `false` and `require_purchase_confirmation` is `true`, and marks every task `purchase_allowed: false`. No script in this repository calls an ordering service; the hosts the code contacts are ReadCube, Scite, and arXiv and bioRxiv in the historical feed collector `discovery-feeds.py`.

## Development

```sh
npm ci
npm test
npm run test:python
```

`npm test` runs every `*.test.mjs` and `*.test.ts` file with `node --test`; it needs no credentials and uses no live service. Without a PocketBase binary or Kopia it reports those tests as skipped (`not run: missing PocketBase binary`, set `READCUBE_TEST_POCKETBASE_BINARY`; `not run: missing Kopia binary`, set `READCUBE_KOPIA_TEST_BINARY`), and without Playwright's Chromium it skips the browser test. `npm run verify` is the full gate and fails on any skipped test; [REPRODUCING.md](plugins/literature-scout/pocketbase-pilot/REPRODUCING.md#tests-and-acceptance) lists what it needs.

## License

Source-available under [CC BY-NC-SA 4.0](LICENSE): you may use, adapt and share it for noncommercial purposes, with attribution, under the same license. It is not open source, because the license forbids commercial use. Changes are listed in [CHANGELOG.md](CHANGELOG.md).
