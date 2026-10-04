# Reproduce the Mac discovery service

This directory and `../skills/readcube-discovery-intake` contain the service and coordinator source. ReadCube owns the papers, tags and attachments. PocketBase owns the discovery profile and immutable workflow history. Git contains neither database nor private research data.

## Required inputs

- This checkout and Node.js 22.18 or later (native TypeScript stripping is used by the experimental collector). Install the ReadCube package's locked dependencies with `npm ci` in `plugins/readcube` when needed.
- The exact macOS arm64 PocketBase 0.40.4 runtime in `runtime-lock.json`. Preserve the original download or obtain that pinned release; compare both archive and executable SHA-256 before use. The lock records local checksums, not independent signature verification. A different platform/version requires a reviewed lock update and new acceptance tests.
- Private `workflow-settings.json`, `deployment.local.json` and `provision.local.json`. Examples are schema guides, not runnable defaults. Every identity, path, port and credential reference must be explicit.
- Existing 1Password items and the approved Keychain reader. Source control and backups contain references only, never their plaintext secrets. Setup does not grant vault access or bypass native approval.

On the current Mac, the private configuration files are under `/Users/example/.local/state/readcube-discovery-intake/pocketbase-pilot`. The installed workflow settings remain in `/Users/example/.codex/skills/readcube-discovery-intake/workflow-settings.json`. Deployment paths remain where they were; this change does not relocate the live database.

## Choose the right reconstruction

| Need | Use | Preserves |
| --- | --- | --- |
| Recover the actual current service | Verified stopped backup and `restore-copy` | Accounts, all profile revisions, versioned heads, events and evidence |
| Rebuild schema from an original import manifest | `init-copy`, then explicit account provisioning | Manifest profile/events/evidence; not later revisions or existing account state |
| Reinstall coordinator code | `install-discovery-skill.mjs` | Existing private settings, with previous installation retained separately |
| Recover the accepted paper/tag starting set | Private accepted-baseline snapshot plus current ReadCube checks | Exact record IDs and projected metadata/tags; no blind reimports |

An empty test database or old import manifest is not a replacement for the current state. JSON exports are useful for inspection but do not reconstruct the full versioned head. Use the stopped database backup for real recovery.

## Backup the running Mac service

From the repository root:

```text
node plugins/readcube/pocketbase-pilot/scripts/backup-service.mjs ABS_DEPLOYMENT_CONFIG NEW_ABSOLUTE_BACKUP_DIRECTORY
```

The helper checks the exact LaunchAgent definition and running state, unloads only that job, verifies no database files remain open, copies into a new private directory, checks source/destination hashes, and reloads the same job even if copying fails. It never force-kills a process or replaces a database. A failed reload requires immediate manual attention. Do not run discovery while this brief backup operation is in progress.

The backup includes the pinned executable, deployed hooks and migrations, complete database, public directory, private settings and credential references, installed coordinator, and the explicitly named additional-state directories. Current configuration includes all private run receipts (including the 47-paper baseline), legacy intake history and legacy download history. The source profile's current content is in PocketBase; its historical source path remains provenance. ReadCube attachment bytes are not a complete part of this backup; library backups are a separate workflow.

The final `service_reload: dispatched` result is not a health claim. After the helper exits, verify the local health endpoint and run a new authenticated workflow snapshot. Compare profile hash, head versions, event/evidence content and counts with the pre-backup snapshot. Inspect the actual listener to confirm loopback-only binding. Do not infer success from a loaded job alone.

For an already unloaded service, `deployment.mjs backup-stopped ABS_DEPLOYMENT_CONFIG NEW_BACKUP_DIRECTORY` performs only the guarded copy. It refuses a loaded job or an open database. `deployment.mjs verify-backup ABS_BACKUP_DIRECTORY` verifies hashes and rejects changed, missing, extra or symlinked files. Preserve the backup manifest with the backup.

## Restore to an isolated copy first

```text
node plugins/readcube/pocketbase-pilot/scripts/deployment.mjs restore-copy ABS_BACKUP_DIRECTORY NEW_ABSOLUTE_RESTORE_DIRECTORY EXPLICIT_UNUSED_PORT EXPLICIT_TEST_LABEL
```

The output is stopped and unregistered. It does not change Tailscale, replace the live service, or point the installed coordinator at the clone. The returned command is bound to loopback and disables automatic schema generation and hook watching. Start it only for read-only restore verification, on an unused port, with no second discovery runner.

The clone's settings target the clone's port; its run/baseline paths point into the restored additional state. Original profile/event evidence paths inside database payloads remain immutable provenance, not instructions to read or write the old files. Use the clone's explicit settings path when exporting a workflow snapshot and compare it with the original. Stop the clone after checking it. Keep the original backup stopped and untouched.

`scripts/verify-restored-copy.mjs ABS_CLONE_CONFIG ABS_BACKUP_DIRECTORY ABS_PRE_BACKUP_SNAPSHOT NEW_PRIVATE_REPORT` starts and stops only the separate clone. It verifies the backup, rejects the original port/label and overlapping canonical data paths, confirms the clone is stopped, checks anonymous denial, authenticates with the restricted workflow account, compares exact workflow state and backed-up baseline bytes, and records the result privately. Original settings and data do not need to survive: use the pre-backup snapshot preserved with the private run receipts in the backup. It makes no library or workflow-history writes. It requires access to the existing credential reader; denial stops verification.

For actual recovery, first unload the old LaunchAgent and confirm the writer is stopped. Verify the chosen restore separately. Render the replacement plist with `deployment.mjs render-plist ABS_NEW_CONFIG NEW_PLIST_PATH`, inspect its exact paths, and register one writer. Update private client settings only after successful authentication and parity checks. Never synchronize live SQLite files or auto-fallback to the original JSON files.

## Fresh schema and original-manifest import

```text
node plugins/readcube/pocketbase-pilot/scripts/deployment.mjs init-copy ABS_PINNED_BINARY ABS_PRIVATE_MANIFEST NEW_ABSOLUTE_DIRECTORY EXPLICIT_PORT EXPLICIT_LABEL
```

This creates new data/hooks/migrations/public/log directories and a rendered LaunchAgent. It imports only into the new database, creates workflow-access schema, and leaves the service stopped. It creates no accounts or workflow settings and does not load the LaunchAgent. Source hashes and lock validation reject the wrong runtime. The original `build-private-manifest.mjs` and `import-private-copy.mjs` are retained for the legacy file-to-database migration; they are not the current backup strategy.

For a new service, save explicit provision settings, then use `bootstrap-admin.mjs ABS_DEPLOYMENT_CONFIG ABS_PROVISION_CONFIG`. It retrieves the selected existing administrator Login through native 1Password and sends its credentials through migration stdin. An existing bootstrap migration or account blocks the operation; it never resets an existing password. Preserve any failure and reconcile before retrying.

Start the explicitly inspected loopback command, then run `provision-workflow-account.mjs provision-local ABS_PROVISION_CONFIG`. This checks existing accounts and vault items first, creates only the missing restricted workflow account/item, and verifies login plus the scoped snapshot. It may require native 1Password approval. Preserve returned item IDs; put references, not passwords, in the new settings file. A lost result is not permission to create another account. Do not run provisioning against the current service merely to reproduce a test.

Use `../scripts/install-discovery-skill.mjs` with explicit source, destination, private-settings and new backup paths. Its [installation guidance](../skills/readcube-discovery-intake/references/installation.md) describes read-back verification. The Mac service runs at user login, not while logged out or powered off. A reboot/login acceptance test remains separate.

## Historical migration differences

The first running pilot applied an older inline import validator and single-profile exporter. Its `1700000003_restore_export.js` is a second copy of that older exporter from the original recovery exercise. The deployed hook files match the maintained hooks. The newer source import delegates to the shared manifest validator; the newer exporter retains multiple profile revisions and the workflow head.

Do not rewrite applied migration files and expect PocketBase to rerun them. Backups preserve the exact deployed migration directory. Fresh `init-copy` uses schema/import/workflow-access migrations only; exports are explicit offline operations, never startup side effects. The API acceptance suite validates the newer exporter on disposable stopped copies, including profile history and served restoration. No live migrations were rerun for this source-control cleanup.

## Tests and acceptance

Run all local code checks with one command from the checkout root:

```text
node plugins/readcube/pocketbase-pilot/scripts/test-reproducibility.mjs ABS_PINNED_BINARY NEW_PRIVATE_VERIFICATION_DIRECTORY
```

This requires the already installed `uv` and package dependencies. It runs the suites below plus MCP typecheck/tests/build, stops on a failed suite, and saves private logs and a hash-bound source/test report. It adds no job timeouts or packages. The isolated service-restoration readback is separate because it uses the existing private database and credential reader.

Set the two non-secret test paths explicitly:

```text
export READCUBE_TEST_POCKETBASE_BINARY=/ABSOLUTE/PATH/TO/pocketbase
export READCUBE_TEST_COORDINATOR_DIRECTORY=/ABSOLUTE/CHECKOUT/plugins/readcube/skills/readcube-discovery-intake/scripts
node --test plugins/readcube/pocketbase-pilot/scripts/*.test.mjs
node plugins/readcube/pocketbase-pilot/scripts/offline-test.mjs test-offline /ABSOLUTE/PATH/TO/pocketbase
node --test plugins/readcube/skills/readcube-discovery-intake/scripts/*.test.mjs
node --test scripts/dimensions-pilot.test.ts plugins/readcube/scripts/save-intake-baseline.test.mjs plugins/readcube/scripts/install-discovery-skill.test.mjs
uv run plugins/readcube/scripts/test-discovery-rank.py
uv run plugins/readcube/scripts/test-discovery-feeds.py
```

The suites use disposable data, fixture accounts and simulated provider boundaries. They test permission denial, version conflicts, immutable replay, lost acknowledgements, worker interruption, invalid evidence, stopped-copy restoration, private copying and installation. They do not perform production imports, paid acquisition, real provider-failure injection, or scheduled discovery.

Also run the MCP package's existing `npm run check`, `npm test` and `npm run build` in `plugins/readcube`. This operational source checkpoint does not itself upgrade or activate the MCP in existing chats.

## First-round baseline

The accepted set is the 47 current `_Intake Reading List` records as of 2026-10-04, with 202 exact tag assignments across ten tags. The private baseline directory contains a complete bibliography, membership manifest, two matching exact-record reads, user acceptance and `accepted-baseline.json`. Every record has explicit tags; missing tags are not converted to empty arrays. The reusable `../scripts/save-intake-baseline.mjs` refuses partial scope, changed records, missing membership or missing tag fields.

No paper was imported, removed, retagged, rated or marked read by this reproducibility work. Additional discovery can be requested later. The baseline and its tags belong in private backups, not Git. It preserves attachment identities/descriptors, not all PDF bytes or annotation bodies; any later library restoration must retain that distinction.

NAS relocation, public exposure, scheduling and a second-host discovery installation remain outside this deployment.
