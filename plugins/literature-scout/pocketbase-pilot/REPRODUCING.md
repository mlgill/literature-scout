# Set up, back up and restore the service

This runbook covers the optional [workflow-state service](README.md): creating one, taking a local backup, restoring it and running verification. The service source is in this directory and the coordinator source is in `../skills/discovery-intake`. Git holds neither a database nor private research data. Run every command from the repository root with absolute paths.

## Required inputs

- This checkout on macOS (Apple silicon) and Node.js 22.18 or later.
- PocketBase 0.40.4 for macOS arm64, pinned in `runtime-lock.json`. Compare the archive and executable against the recorded SHA-256 values (`deployment.mjs verify-binary ABS_PINNED_BINARY` checks the executable). The lock records checksums, not a signature check. Another version or platform requires an updated lock and a new verification run.
- `workflow.json`, `deployment.json` and `provision.json` in one private directory (`ABS_CONFIG_DIRECTORY`). [`../config/example-mac`](../config/example-mac/README.md) shows one complete set with an HTTPS origin. `deployment.example.json` and `provision.example.json` here are loopback-only example templates and are not loaded automatically.
- One email address (shared by the administrator and workflow accounts) and two different passwords of 32 to 72 ASCII characters each, supplied through environment variables.

On the service host, three runtime copies must match `ABS_CONFIG_DIRECTORY` byte for byte: the installed `workflow-settings.json` at `settings`, plus `deployment.local.json` and `provision.local.json` in `working_directory`. Check them before a backup or restore:

```text
node plugins/literature-scout/scripts/verify-machine-config.mjs check-runtime ABS_CONFIG_DIRECTORY
```

The check reads no credentials. If it reports drift, update `ABS_CONFIG_DIRECTORY` first, then install the runtime copies.

## Choose the starting point

| Need | Use | Result |
| --- | --- | --- |
| Recover an existing service | Verified stopped backup and `restore-copy` | Accounts, all profile revisions, versioned head, events and evidence |
| Create a new service | `init-empty`, then account provisioning | An empty profile with no history |
| Import existing file-backed history | `build-private-manifest.mjs` and `init-copy` | Imported profile, events and evidence (no accounts until provisioned) |
| Reinstall coordinator code and settings | `install-discovery-skill.mjs` with your `workflow.json` | Exact settings bytes, with the previous installation preserved in a backup |

An empty database, an old import manifest or a JSON export cannot replace a stopped backup because none of them rebuilds accounts or the versioned head.

## Back up the running service

Backups require settings using the `pocketbase` backend, an existing `workflow_state.runs` directory and an existing `workflow_state.accepted_baseline` JSON file, each inside exactly one `additional_state` directory. Every directory listed in `additional_state` must already exist on disk. The baseline file is required for backups and restore verification, not for sign-in. Only for a genuinely empty starting set (never overwrite an existing baseline), create `workflow_state.accepted_baseline` with `{"member_count":0,"papers":[],"tag_assignments":0}`; for nonempty intake, follow [Accepted baseline](#accepted-baseline).

Pause workflow writes. With `SCOUT_POCKETBASE_IDENTITY` and `SCOUT_POCKETBASE_PASSWORD` set in the environment, capture an authenticated snapshot to a new file under `workflow_state.runs` so the backup includes it, then take the backup into a new directory whose parent is owner-only and outside every source directory:

```text
SCOUT_WORKFLOW_SETTINGS=ABS_SETTINGS node plugins/literature-scout/skills/discovery-intake/scripts/workflow-state.mjs snapshot NEW_ABSOLUTE_SNAPSHOT_FILE
node plugins/literature-scout/pocketbase-pilot/scripts/backup-service.mjs ABS_DEPLOYMENT_CONFIG NEW_ABSOLUTE_BACKUP_DIRECTORY
```

`backup-service.mjs` checks the LaunchAgent definition against `deployment.json`, unloads that job, confirms no process holds the database open, copies and hash-checks the files, and reloads the job even if copying fails. It never force-kills a process or replaces a database. If it reports `service_restart_failed_manual_attention_required`, reload the job manually.

The backup contains the pinned executable, deployed hooks and migrations, database, public directory, settings and deployment/provision files, installed coordinator and each `additional_state` directory as `state-NAME`. It does not include library attachments.

`service_reload: dispatched` means the job was reloaded, not that it is healthy. Afterward, check `/api/health`, take a second snapshot and compare it with the first.

Two related commands handle an already unloaded service and manifest checks:

```text
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs backup-stopped ABS_DEPLOYMENT_CONFIG NEW_ABSOLUTE_BACKUP_DIRECTORY
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs verify-backup ABS_BACKUP_DIRECTORY
```

`backup-stopped` refuses a loaded job or open database. `verify-backup` rechecks every hash and rejects changed, missing, extra or symlinked files. Keep `backup-manifest.json` with the backup.

## Restore to an isolated copy first

```text
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs restore-copy ABS_BACKUP_DIRECTORY NEW_ABSOLUTE_RESTORE_DIRECTORY UNUSED_PORT TEST_LABEL
```

`UNUSED_PORT` and `TEST_LABEL` must differ from the original service's. The result is a stopped, unregistered clone with its own `deployment.json`, loopback-only origins and settings pointing at the clone's port and restored state directories. The live service, its settings and the backup remain unchanged.

With the clone stopped and `SCOUT_POCKETBASE_IDENTITY` and `SCOUT_POCKETBASE_PASSWORD` set in the environment, verify the clone and write the report to a new file in an owner-only directory:

```text
node plugins/literature-scout/pocketbase-pilot/scripts/verify-restored-copy.mjs ABS_CLONE_CONFIG ABS_BACKUP_DIRECTORY ABS_PRE_BACKUP_SNAPSHOT NEW_PRIVATE_REPORT
```

`ABS_CLONE_CONFIG` is the clone's `deployment.json`. `ABS_PRE_BACKUP_SNAPSHOT` is the pre-backup snapshot inside the backup (for example, `runs/pre-backup.json` becomes `state-runs/pre-backup.json`).

The verifier starts the clone on loopback, checks that anonymous access is denied, signs in with the workflow account, compares the workflow state and accepted-baseline bytes with the backup, writes the report and stops the clone. It makes no library or history writes.

To promote a verified restore into service:

1. Unload the old LaunchAgent and confirm its process has exited.
2. Update the restored directory's `deployment.json` (and runtime settings/provision copies if port, paths or origins changed) and render its plist with `deployment.mjs render-plist ABS_NEW_CONFIG NEW_PLIST_PATH`. Inspect the rendered paths.
3. Load that single job, then confirm sign-in and a snapshot before pointing client settings at it.

## Create a new service

From the repository root, initialize an empty database in a new directory inside an owner-only parent, with an unused port and unique launch label:

```text
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs init-empty ABS_PINNED_BINARY NEW_ABSOLUTE_DIRECTORY PORT LABEL
```

This creates `data`, `hooks`, `migrations`, `public`, `logs`, an empty profile, `deployment.json` and `launchagent.plist`, and leaves the service stopped.

1. Prepare `ABS_CONFIG_DIRECTORY` with `workflow.json`, `deployment.json` and `provision.json`:
   - **Workflow settings (`workflow.json`):** Start from `../skills/discovery-intake/workflow-settings.example.json` (or `../config/example-mac/workflow.json`), keeping `"credentials": "environment"`, replacing the placeholder state paths and setting `workflow_state.storage.base_url` to `http://127.0.0.1:PORT`.
   - **Deployment (`deployment.json`):** Start from the file generated by `init-empty` (which sets matching `discovery-intake` `skill_directory` and `settings` paths; update both if you install elsewhere). Set `plist` to where you will load the LaunchAgent (under `~/Library/LaunchAgents` for login startup) and add any remote HTTPS origin to `origins`.
   - **State directories and plist:** List `additional_state` directories in `deployment.json` so `workflow_state.history`, `downloads.history`, `workflow_state.runs` and `workflow_state.accepted_baseline` each fall inside exactly one, and create those directories (mode `0700`). A baseline file is required for backups, not for sign-in: for a genuinely empty starting set only (never overwrite an existing baseline), create `workflow_state.accepted_baseline` with `{"member_count":0,"papers":[],"tag_assignments":0}`; for nonempty intake, follow [Accepted baseline](#accepted-baseline). Render the LaunchAgent at the new `plist` path with `node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs render-plist ABS_CONFIG_DIRECTORY/deployment.json ABS_PLIST`. The output path must be unused.
   - **Provisioning (`provision.json`):** Start from `provision.example.json` (keeping `"credentials": "environment"`), setting `email`, `base_url` (`http://127.0.0.1:PORT`) and `tailnet_url` (`null` for local-only use, or the HTTPS origin added to `deployment.json`).
2. Supply `SCOUT_POCKETBASE_ADMIN_PASSWORD` (32 to 72 ASCII characters) through the process environment (never pass passwords in command arguments) and create the administrator while the service is stopped:

   ```text
   node plugins/literature-scout/pocketbase-pilot/scripts/bootstrap-admin.mjs ABS_CONFIG_DIRECTORY/deployment.json ABS_CONFIG_DIRECTORY/provision.json
   ```

3. Load the LaunchAgent (`launchctl bootstrap gui/UID ABS_PLIST`, see [service instructions](README.md#operation-and-access)). Supply `SCOUT_POCKETBASE_PASSWORD` (a different 32 to 72 ASCII character password) alongside `SCOUT_POCKETBASE_ADMIN_PASSWORD` through the process environment and provision the restricted `discovery_workflows` account under the same email:

   ```text
   node plugins/literature-scout/pocketbase-pilot/scripts/provision-workflow-account.mjs provision-local ABS_CONFIG_DIRECTORY/provision.json
   ```

   Unset `SCOUT_POCKETBASE_ADMIN_PASSWORD` afterward. Clients use only `SCOUT_POCKETBASE_IDENTITY` (the configured email) and `SCOUT_POCKETBASE_PASSWORD`.
4. Copy `deployment.json` and `provision.json` into `working_directory` as `deployment.local.json` and `provision.local.json` with owner-only permissions (`chmod 600`).
5. Install the coordinator with your settings and verify that the runtime copies match `ABS_CONFIG_DIRECTORY`. See [installation.md](../skills/discovery-intake/references/installation.md) for the backup directory requirement.

   ```text
   node plugins/literature-scout/scripts/install-discovery-skill.mjs ABS_CHECKOUT/plugins/literature-scout/skills/discovery-intake INSTALLED_DISCOVERY ABS_CONFIG_DIRECTORY/workflow.json NEW_ABSOLUTE_BACKUP
   node plugins/literature-scout/scripts/verify-machine-config.mjs check-runtime ABS_CONFIG_DIRECTORY
   ```

## Offline import and export

To start from existing file-backed history (`interest-profile.json`, `events/` and `download-history/`) instead of `init-empty`, build an import manifest first and pass it to `init-copy`:

```text
node plugins/literature-scout/pocketbase-pilot/scripts/build-private-manifest.mjs ABS_SOURCE_ROOT NEW_ABSOLUTE_MANIFEST ABS_CHECKOUT/plugins/literature-scout/skills/discovery-intake/scripts/intake-workflow.mjs ABS_CHECKOUT/plugins/literature-scout/skills/discovery-intake/scripts/download-history.mjs
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs init-copy ABS_PINNED_BINARY NEW_ABSOLUTE_MANIFEST NEW_ABSOLUTE_DIRECTORY PORT LABEL
```

Then finish setup with steps 1 through 5 under [Create a new service](#create-a-new-service). Unlike `init-empty`, `init-copy` does not align `skill_directory` and `settings` to `discovery-intake`, so set `skill_directory` to `INSTALLED_DISCOVERY` and `settings` to `INSTALLED_DISCOVERY/workflow-settings.json` in `deployment.json`.

`pb_migrations/1700000002_export_snapshot.js` is an offline inspection export and is not installed in startup migrations. Use stopped backups for recovery.

## Accepted baseline

`workflow_state.accepted_baseline` records the papers accepted as the starting intake set with their tags. `../scripts/save-intake-baseline.mjs` writes it from a complete bibliography and two matching reads, refusing partial scope, changed records or missing tag fields without modifying the library. It stores attachment descriptors rather than PDF bytes or annotation text and belongs in private backups, not Git.

## Tests and acceptance

For quick checks, `npm test` runs the Node test suites (skipping tests that need PocketBase, Playwright's Chromium or macOS when absent) and `npm run test:python` runs both Python suites.

For standard verification, where any skipped test fails the run:

```text
npm run verify -- ABS_PINNED_BINARY NEW_PRIVATE_VERIFICATION_DIRECTORY
```

This needs `uv`, the pinned PocketBase binary, locked dev dependencies (`npm ci --ignore-scripts`) and Playwright's Chromium (`npx playwright install chromium`), with a new verification directory inside an existing owner-only parent. It runs the service, coordinator, brief, script and browser test suites, the offline migration suite and both Python suites, stops on the first failure, and writes logs and source hashes into the verification directory.

All suites use temporary loopback services, generated accounts and simulated library providers. Passing tests do not verify a live service or live library.
