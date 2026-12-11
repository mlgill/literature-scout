# Reproduce the Mac discovery service

This directory and `../skills/readcube-discovery-intake` contain the service and coordinator source. An example of the complete policy and Mac configuration is in [`../config/example-mac`](../config/example-mac/README.md); copy it to a private directory and replace its placeholder values. ReadCube owns the papers, tags and attachments. PocketBase owns the discovery profile and immutable workflow history. Git contains neither database nor private research data.

## Required inputs

- This checkout and Node.js 22.18 or later (native TypeScript stripping is used by the experimental collector). Install the repository's locked dependencies with `npm ci` at the repository root when needed: the collector imports `tough-cookie`, and the browser test needs `playwright` and its Chromium (`npx playwright install chromium`).
- The exact macOS arm64 PocketBase 0.40.4 runtime in `runtime-lock.json`. Preserve the original download or obtain that pinned release; compare both archive and executable SHA-256 before use. The lock records local checksums, not independent signature verification. A different platform/version requires a reviewed lock update and new acceptance tests.
- Your own `workflow.json`, `deployment.json` and `provision.json`, copied from `../config/example-mac` and filled in with the machine's policy, identity references and paths. There is no configuration layering or inferred default.
- Existing 1Password items and the approved Keychain reader. The source-controlled JSON contains references only, never credential values. Full database backups contain sensitive authentication state, including password hashes and token keys, as well as private research state. Protect those backups accordingly. Setup does not grant vault access or bypass native approval.

On the current Mac, `deployment.local.json` and `provision.local.json` under `/Users/example/.local/state/readcube-discovery-intake/pocketbase-pilot` are runtime copies of the authoritative deployment/provision files. Installed workflow settings remain in `/Users/example/.codex/skills/readcube-discovery-intake/workflow-settings.json`, copied from authoritative `workflow.json`. Deployment paths remain unchanged; this does not relocate the live database.

Before current-machine backup/reconstruction, verify the runtime copies with `node plugins/literature-scout/scripts/verify-machine-config.mjs check-runtime ABS_CONFIG_DIRECTORY` from the checkout root. The check reads only non-secret configuration and fails on any byte drift; resolve differences explicitly instead of accepting a hidden local override. Update source first for future approved policy changes, then install the approved runtime copies separately.

## Choose the right reconstruction

| Need | Use | Preserves |
| --- | --- | --- |
| Recover the actual current service | Verified stopped backup and `restore-copy` | Accounts, all profile revisions, versioned heads, events and evidence |
| Rebuild schema from an original import manifest | `init-copy`, then explicit account provisioning | Manifest profile/events/evidence; not later revisions or existing account state |
| Reinstall coordinator code and approved policy | `install-discovery-skill.mjs` with authoritative `workflow.json` | Exact approved policy, with previous installation/settings retained separately |
| Recover the accepted paper/tag starting set | Private accepted-baseline snapshot plus current ReadCube checks | Exact record IDs and projected metadata/tags; no blind reimports |

An empty test database or old import manifest is not a replacement for the current state. JSON exports are useful for inspection but do not reconstruct the full versioned head. Use the stopped database backup for real recovery.

## Backup the running Mac service

From the repository root:

```text
node plugins/literature-scout/pocketbase-pilot/scripts/backup-service.mjs ABS_DEPLOYMENT_CONFIG NEW_ABSOLUTE_BACKUP_DIRECTORY
```

The helper checks the exact LaunchAgent definition and running state, unloads only that job, verifies no database files remain open, copies into a new private directory, checks source/destination hashes, and reloads the same job even if copying fails. It never force-kills a process or replaces a database. A failed reload requires immediate manual attention. Do not run discovery while this brief backup operation is in progress.

The backup includes the pinned executable, deployed hooks and migrations, complete database, public directory, private settings and credential references, installed coordinator, and the explicitly named additional-state directories. Current configuration includes all private run receipts (including the 47-paper baseline), legacy intake history and legacy download history. The source profile's current content is in PocketBase; its historical source path remains provenance. ReadCube attachment bytes are not a complete part of this backup; library backups are a separate workflow.

The final `service_reload: dispatched` result is not a health claim. After the helper exits, verify the local health endpoint and run a new authenticated workflow snapshot. Compare profile hash, head versions, event/evidence content and counts with the pre-backup snapshot. Inspect the actual listener to confirm loopback-only binding. Do not infer success from a loaded job alone.

For an already unloaded service, `deployment.mjs backup-stopped ABS_DEPLOYMENT_CONFIG NEW_BACKUP_DIRECTORY` performs only the guarded copy. It refuses a loaded job or an open database. `deployment.mjs verify-backup ABS_BACKUP_DIRECTORY` verifies hashes and rejects changed, missing, extra or symlinked files. Preserve the backup manifest with the backup.

## Restore to an isolated copy first

```text
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs restore-copy ABS_BACKUP_DIRECTORY NEW_ABSOLUTE_RESTORE_DIRECTORY EXPLICIT_UNUSED_PORT EXPLICIT_TEST_LABEL
```

The output is stopped and unregistered. It does not change Tailscale, replace the live service, or point the installed coordinator at the clone. The returned command is bound to loopback and disables automatic schema generation and hook watching. Start it only for read-only restore verification, on an unused port, with no second discovery runner.

The clone's settings target the clone's port; its run/baseline paths point into the restored additional state. Original profile/event evidence paths inside database payloads remain immutable provenance, not instructions to read or write the old files. Use the clone's explicit settings path when exporting a workflow snapshot and compare it with the original. Stop the clone after checking it. Keep the original backup stopped and untouched.

`scripts/verify-restored-copy.mjs ABS_CLONE_CONFIG ABS_BACKUP_DIRECTORY ABS_PRE_BACKUP_SNAPSHOT NEW_PRIVATE_REPORT` starts and stops only the separate clone. It verifies the backup, rejects the original port/label and overlapping canonical data paths, confirms the clone is stopped, checks anonymous denial, authenticates with the restricted workflow account, compares exact workflow state and backed-up baseline bytes, and records the result privately. Original settings and data do not need to survive: use the pre-backup snapshot preserved with the private run receipts in the backup. It makes no library or workflow-history writes. It requires access to the existing credential reader; denial stops verification.

For actual recovery, first unload the old LaunchAgent and confirm the writer is stopped. Verify the chosen restore separately. Render the replacement plist with `deployment.mjs render-plist ABS_NEW_CONFIG NEW_PLIST_PATH`, inspect its exact paths, and register one writer. Update private client settings only after successful authentication and parity checks. Never synchronize live SQLite files or auto-fallback to the original JSON files.

## Fresh schema and original-manifest import

```text
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs init-copy ABS_PINNED_BINARY ABS_PRIVATE_MANIFEST NEW_ABSOLUTE_DIRECTORY EXPLICIT_PORT EXPLICIT_LABEL
```

This creates new data/hooks/migrations/public/log directories and a rendered LaunchAgent. It imports only into the new database, creates workflow-access schema, and leaves the service stopped. It creates no accounts or workflow settings and does not load the LaunchAgent. Source hashes and lock validation reject the wrong runtime. The original `build-private-manifest.mjs` and `import-private-copy.mjs` are retained for the legacy file-to-database migration; they are not the current backup strategy.

For a new service, save explicit provision settings, then use `bootstrap-admin.mjs ABS_DEPLOYMENT_CONFIG ABS_PROVISION_CONFIG`. It retrieves the selected existing administrator Login through native 1Password and sends its credentials through migration stdin. An existing bootstrap migration or account blocks the operation; it never resets an existing password. Preserve any failure and reconcile before retrying.

Start the explicitly inspected loopback command, then run `provision-workflow-account.mjs provision-local ABS_PROVISION_CONFIG`. This checks existing accounts and vault items first, creates only the missing restricted workflow account/item, and verifies login plus the scoped snapshot. It may require native 1Password approval. Preserve returned item IDs; put references, not passwords, in the new settings file. A lost result is not permission to create another account. Do not run provisioning against the current service merely to reproduce a test.

For current-machine reconstruction, preserve `deployment.json` and `provision.json` exactly as `deployment.local.json` and `provision.local.json` at their runtime paths above, with owner-only permissions. Existing files must be compared and preserved before an authorized replacement; never overwrite a changed local copy blindly. These files do not create accounts or recover a database. Existing credentials remain in 1Password; absent or inaccessible credentials require separate reconciliation, not automatic provisioning.

Install coordinator code and the authoritative policy explicitly (replace `ABS_CHECKOUT`, `ABS_CONFIG_DIRECTORY` and `NEW_ABSOLUTE_BACKUP` with actual absolute paths):

```text
node plugins/literature-scout/scripts/install-discovery-skill.mjs ABS_CHECKOUT/plugins/literature-scout/skills/readcube-discovery-intake /Users/example/.codex/skills/readcube-discovery-intake ABS_CONFIG_DIRECTORY/workflow.json NEW_ABSOLUTE_BACKUP
node plugins/literature-scout/scripts/verify-machine-config.mjs check-runtime ABS_CONFIG_DIRECTORY
```

The installer preserves the previous installed code/settings, writes the supplied policy byte-for-byte, and does not modify the service or library. Its [installation guidance](../skills/readcube-discovery-intake/references/installation.md) describes read-back verification. The Mac service runs at user login, not while logged out or powered off. A reboot/login acceptance test remains separate.

## Historical migration differences

The first running pilot applied an older inline import validator and single-profile exporter. Its `1700000003_restore_export.js` is a second copy of that older exporter from the original recovery exercise. The deployed hook files match the maintained hooks. The newer source import delegates to the shared manifest validator; the newer exporter retains multiple profile revisions and the workflow head.

Do not rewrite applied migration files and expect PocketBase to rerun them. Backups preserve the exact deployed migration directory. Fresh `init-copy` uses schema/import/workflow-access migrations only; exports are explicit offline operations, never startup side effects. The API acceptance suite validates the newer exporter on disposable stopped copies, including profile history and served restoration. No live migrations were rerun for this source-control cleanup.

## Tests and acceptance

Run all local code checks with the canonical package command from `plugins/readcube`:

```text
READCUBE_KOPIA_TEST_BINARY=ABS_KOPIA_BINARY npm run verify -- ABS_PINNED_BINARY NEW_PRIVATE_VERIFICATION_DIRECTORY
```

This delegates to `scripts/test-reproducibility.mjs`; the direct script entrypoint remains available. Supply absolute paths, with a new verification directory under an existing owner-only parent. It requires the already installed `uv`, the pinned PocketBase binary, locked package development dependencies, and the pinned Chromium test browser (`npx playwright install chromium` in `plugins/readcube`). It typechecks and builds before running bundled MCP and real-browser HTML tests, then automatically discovers every Node test in the coordinator, package-script, repository-script and PocketBase-script directories, runs offline migrations and both Python suites. Missing prerequisites fail rather than skip. It stops on a failed suite and saves private logs plus hashes of the tested source, fixtures, configuration, lockfile and built bundles. It adds no job timeouts or packages while running.

PocketBase API acceptance here starts only disposable loopback fixture services, with generated test accounts and fresh temporary databases. No existing service, production database, private credentials, authenticated browser profile or live ReadCube library is used. Real service-restoration readback, live library/provider acceptance and scheduled end-to-end runs remain separately authorized gates; a green offline result does not claim those outcomes.

From the repository root, `npm test` runs every Node test file in the repository against this checkout's coordinator scripts and reports each test it cannot run, with the missing PocketBase binary, Kopia binary or Playwright browser, as skipped. `npm run test:python` runs both Python suites. To run the suites individually, set the two non-secret test paths explicitly:

```text
export READCUBE_TEST_POCKETBASE_BINARY=/ABSOLUTE/PATH/TO/pocketbase
export READCUBE_TEST_COORDINATOR_DIRECTORY=/ABSOLUTE/CHECKOUT/plugins/literature-scout/skills/readcube-discovery-intake/scripts
node --test plugins/literature-scout/pocketbase-pilot/scripts/*.test.mjs
node plugins/literature-scout/pocketbase-pilot/scripts/offline-test.mjs test-offline /ABSOLUTE/PATH/TO/pocketbase
node --test plugins/literature-scout/skills/readcube-discovery-intake/scripts/*.test.mjs
node --test plugins/literature-scout/scripts/verify-machine-config.test.mjs
node --test scripts/dimensions-pilot.test.ts plugins/literature-scout/scripts/save-intake-baseline.test.mjs plugins/literature-scout/scripts/install-discovery-skill.test.mjs
uv run plugins/literature-scout/scripts/test-discovery-rank.py
uv run plugins/literature-scout/scripts/test-discovery-feeds.py
```

The suites use disposable data, fixture accounts and simulated provider boundaries. They test permission denial, version conflicts, immutable replay, lost acknowledgements, worker interruption, invalid evidence, stopped-copy restoration, private copying and installation. They do not perform production imports, paid acquisition, real provider-failure injection, or scheduled discovery.

The MCP package's `npm test` is a focused core suite, not the full gate; use `npm run check && npm run build && npm test` for local iteration. The canonical `npm run verify` already includes those checks in that order. This source checkpoint does not itself upgrade or activate the MCP in existing chats.

## First-round baseline

The accepted set is the 47 current `_Intake Reading List` records as of 2026-10-04, with 202 exact tag assignments across ten tags. The private baseline directory contains a complete bibliography, membership manifest, two matching exact-record reads, user acceptance and `accepted-baseline.json`. Every record has explicit tags; missing tags are not converted to empty arrays. The reusable `../scripts/save-intake-baseline.mjs` refuses partial scope, changed records, missing membership or missing tag fields.

No paper was imported, removed, retagged, rated or marked read by this reproducibility work. Additional discovery can be requested later. The baseline and its tags belong in private backups, not Git. It preserves attachment identities/descriptors, not all PDF bytes or annotation bodies; any later library restoration must retain that distinction.

NAS relocation, public exposure, scheduling and a second-host discovery installation remain outside this deployment.
