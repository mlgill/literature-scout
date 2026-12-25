# Set up, back up and restore the service

This runbook covers the optional [workflow-state service](README.md): creating one, taking a local backup, restoring it and running verification. The service source is in this directory and the coordinator source is in `../skills/discovery-intake`. Git holds neither a database nor private research data. Run every command from the repository root with absolute paths.

## Required inputs

- This checkout on macOS (Apple silicon) and Node.js 22.18 or later.
- PocketBase 0.40.4 for macOS arm64, pinned in `runtime-lock.json`. Compare the archive and executable against the recorded SHA-256 values (`deployment.mjs verify-binary ABS_PINNED_BINARY` checks the executable). The lock records checksums, not a signature check. Another version or platform requires an updated lock and a new verification run.
- `workflow.json`, `deployment.json` and `provision.json` in one private directory. [`../config/example-mac`](../config/example-mac/README.md) shows one complete set with an HTTPS origin (which `verify-machine-config.mjs` expects for `tailnet_url`). `deployment.example.json` and `provision.example.json` here are loopback-only example templates and are not loaded automatically.
- The 1Password CLI (`op`), the macOS Keychain and a vault holding the administrator login. Configuration files store references only.

On the service host, three runtime copies must match that configuration directory byte for byte: the installed `workflow-settings.json` at `settings`, plus `deployment.local.json` and `provision.local.json` in `working_directory`. Check them before a backup or restore:

```text
node plugins/literature-scout/scripts/verify-machine-config.mjs check-runtime ABS_CONFIG_DIRECTORY
```

The check reads no credentials. If it reports drift, update the configuration directory first, then install the runtime copies.

## Choose the starting point

| Need | Use | Result |
| --- | --- | --- |
| Recover an existing service | Verified stopped backup and `restore-copy` | Accounts, all profile revisions, versioned head, events and evidence |
| Create a new service | `init-copy` with an import manifest, then account provisioning | Manifest profile, events and evidence (no accounts until provisioned) |
| Reinstall coordinator code and settings | `install-discovery-skill.mjs` with your `workflow.json` | Exact settings bytes, with the previous installation preserved in a backup |

An empty database, an old import manifest or a JSON export cannot replace a stopped backup because none of them rebuilds accounts or the versioned head.

## Back up the running service

Backups require settings using the `pocketbase` backend, an existing `workflow_state.runs` directory and an existing `workflow_state.accepted_baseline` file, each inside exactly one `additional_state` directory.

Pause workflow writes. Capture an authenticated snapshot to a new file under `workflow_state.runs` (so the backup includes it), then take the backup into a new directory whose parent is owner-only and outside every source directory:

```text
READCUBE_WORKFLOW_SETTINGS=ABS_SETTINGS node plugins/literature-scout/skills/discovery-intake/scripts/workflow-state.mjs snapshot NEW_ABSOLUTE_SNAPSHOT_FILE
node plugins/literature-scout/pocketbase-pilot/scripts/backup-service.mjs ABS_DEPLOYMENT_CONFIG NEW_ABSOLUTE_BACKUP_DIRECTORY
```

`backup-service.mjs` checks the LaunchAgent definition against `deployment.json`, unloads that job, confirms no process holds the database open, copies and hash-checks the files, and reloads the job even if copying fails. It never force-kills a process or replaces a database. If it reports `service_restart_failed_manual_attention_required`, reload the job manually.

The backup contains the pinned executable, deployed hooks and migrations, database, public directory, settings and credential references, installed coordinator and each `additional_state` directory as `state-NAME`. It does not include library attachments.

`service_reload: dispatched` means the job was reloaded, not that it is healthy. Afterward, check `/api/health`, take a second snapshot and compare it with the first.

Two related commands handle an already unloaded service and manifest checks:

```text
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs backup-stopped ABS_DEPLOYMENT_CONFIG NEW_ABSOLUTE_BACKUP_DIRECTORY
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs verify-backup ABS_BACKUP_DIRECTORY
```

`backup-stopped` refuses a loaded job or open database. `verify-backup` rechecks every hash and rejects changed, missing, extra or symlinked files. Keep `backup-manifest.json` with the backup.

For encrypted off-device copies, see [BACKUPS.md](BACKUPS.md).

## Restore to an isolated copy first

```text
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs restore-copy ABS_BACKUP_DIRECTORY NEW_ABSOLUTE_RESTORE_DIRECTORY UNUSED_PORT TEST_LABEL
```

`UNUSED_PORT` and `TEST_LABEL` must differ from the original service's. The result is a stopped, unregistered clone with its own `deployment.json`, loopback-only origins and settings pointing at the clone's port and restored state directories. The live service, its settings and the backup remain unchanged.

With the clone stopped, verify it (writing the report to a new file in an owner-only directory):

```text
node plugins/literature-scout/pocketbase-pilot/scripts/verify-restored-copy.mjs ABS_CLONE_CONFIG ABS_BACKUP_DIRECTORY ABS_PRE_BACKUP_SNAPSHOT NEW_PRIVATE_REPORT
```

`ABS_CLONE_CONFIG` is the clone's `deployment.json`. `ABS_PRE_BACKUP_SNAPSHOT` is the pre-backup snapshot inside the backup (for example, `runs/pre-backup.json` becomes `state-runs/pre-backup.json`).

The verifier starts the clone on loopback, checks that anonymous access is denied, signs in with the workflow account, compares the workflow state and accepted-baseline bytes with the backup, writes the report and stops the clone. It uses the credential reader and makes no library or history writes.

To promote a verified restore into service:

1. Unload the old LaunchAgent and confirm its process has exited.
2. Update the restored directory's `deployment.json` (and runtime settings/provision copies if port, paths or origins changed) and render its plist with `deployment.mjs render-plist ABS_NEW_CONFIG NEW_PLIST_PATH`. Inspect the rendered paths.
3. Load that single job, then confirm sign-in and a snapshot before pointing client settings at it.

## Create a new service

```text
node plugins/literature-scout/pocketbase-pilot/scripts/deployment.mjs init-copy ABS_PINNED_BINARY ABS_PRIVATE_MANIFEST NEW_ABSOLUTE_DIRECTORY PORT LABEL
```

`ABS_PRIVATE_MANIFEST` is an import manifest with one profile, its events and its evidence. `build-private-manifest.mjs` builds one from a file-backed state directory containing `interest-profile.json`, `events/` and `download-history/`:

```text
node plugins/literature-scout/pocketbase-pilot/scripts/build-private-manifest.mjs ABS_SOURCE_ROOT NEW_ABSOLUTE_MANIFEST ABS_CHECKOUT/plugins/literature-scout/skills/discovery-intake/scripts/intake-workflow.mjs ABS_CHECKOUT/plugins/literature-scout/skills/discovery-intake/scripts/download-history.mjs
```

`init-copy` creates `data`, `hooks`, `migrations`, `public` and `logs`, imports the manifest into the new database, adds the workflow-access schema, and writes `deployment.json` and `launchagent.plist`. It leaves the service stopped with no accounts and no workflow settings. Then:

1. Base your configuration's `deployment.json` on the generated file. Set `skill_directory` and `settings` to the installed skill, and list `additional_state` directories so `workflow_state.runs` and `workflow_state.accepted_baseline` each fall inside exactly one. If you change label, port, origins or paths, render a new plist with `render-plist`.
2. Create the administrator while the service is stopped. `bootstrap-admin.mjs` reads the login item named by `admin_item_id` and sends its credentials over migration stdin. It refuses if the bootstrap migration already exists and never resets a password.

   ```text
   node plugins/literature-scout/pocketbase-pilot/scripts/bootstrap-admin.mjs ABS_DEPLOYMENT_CONFIG ABS_PROVISION_CONFIG
   ```

3. Load the LaunchAgent, then provision the workflow account. The command creates the login item titled `workflow_title` and the restricted `discovery_workflows` account if missing, then verifies sign-in and a snapshot.

   ```text
   node plugins/literature-scout/pocketbase-pilot/scripts/provision-workflow-account.mjs provision-local ABS_PROVISION_CONFIG
   ```

   Put the returned `item_id` into `workflow.json` as `workflow_state.storage.onepassword_item_id`.
4. Copy `deployment.json` and `provision.json` into `working_directory` as `deployment.local.json` and `provision.local.json` with owner-only permissions.
5. Install the coordinator with your settings and verify the runtime copies. `INSTALLED_DISCOVERY` ends in `discovery-intake` and matches `skill_directory`. See [installation.md](../skills/discovery-intake/references/installation.md) for the backup argument.

   ```text
   node plugins/literature-scout/scripts/install-discovery-skill.mjs ABS_CHECKOUT/plugins/literature-scout/skills/discovery-intake INSTALLED_DISCOVERY ABS_CONFIG_DIRECTORY/workflow.json NEW_ABSOLUTE_BACKUP
   node plugins/literature-scout/scripts/verify-machine-config.mjs check-runtime ABS_CONFIG_DIRECTORY
   ```

## Accepted baseline

`workflow_state.accepted_baseline` records the papers accepted as the starting intake set with their tags. `../scripts/save-intake-baseline.mjs` writes it from a complete bibliography and two matching reads, refusing partial scope, changed records or missing tag fields without modifying the library. It stores attachment descriptors rather than PDF bytes or annotation text and belongs in private backups, not Git.

## Tests and acceptance

For quick checks, `npm test` runs every Node test file (skipping tests that need PocketBase, Kopia, Playwright's Chromium or macOS when absent) and `npm run test:python` runs both Python suites.

For the complete gate, where any skipped test fails the run:

```text
READCUBE_KOPIA_TEST_BINARY=ABS_KOPIA_BINARY npm run verify -- ABS_PINNED_BINARY NEW_PRIVATE_VERIFICATION_DIRECTORY
```

This needs `uv`, the pinned PocketBase binary, a Kopia binary, locked dev dependencies (`npm ci --ignore-scripts`) and Playwright's Chromium (`npx playwright install chromium`), with a new verification directory inside an existing owner-only parent. It runs every Node test directory, the offline migration suite and both Python suites, stops on the first failure, and writes logs and source hashes into the verification directory.

All suites use temporary loopback services, generated accounts, local filesystem Kopia repositories and simulated library providers. Passing tests do not verify a live service, live library or remote storage.
