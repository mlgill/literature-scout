# Off-device backups

`scripts/kopia-backup.mjs` takes one encrypted backup of the [workflow-state service](README.md), uploads it to a Kopia repository in S3-compatible storage and verifies it with a fresh-cache restore. `scripts/kopia-restore-drill.mjs` restores one snapshot into an isolated clone and checks that the service works from it. Both are one-shot commands. Neither installs a scheduler or retries a failed step.

A backup covers the stopped database, deployed binary, hooks and migrations, settings and credential references, installed coordinator, and the `additional_state` directories listed in `deployment.json`. It does not cover the library or its attachments.

For a local stopped copy without Kopia, see [Back up the running service](REPRODUCING.md#back-up-the-running-service).

## Requirements

- A running service and its [deployment configuration](REPRODUCING.md#required-inputs).
- The Kopia CLI.
- An existing encrypted Kopia repository in an S3-compatible bucket, dedicated to these backups, with Kopia's automatic maintenance disabled.
- Vault items for the repository password and the bucket's access key and secret key, readable through the same credential reader as the workflow settings.

## Configuration

Copy `backup.example.json` to a private path outside the repository and replace every placeholder with your host, repository and vault values. You choose the input file name. Both commands take that file as an absolute path argument, separate from the generated backup bundle. The validator checks exact keys and value formats (including endpoints, repository ID and `op://` references).

| Key | Meaning |
| --- | --- |
| `execution_host` | OS hostname allowed to run backups and drills. Any other host exits before touching credentials, the service or the repository. |
| `deployment_config` | Path to the service's `deployment.json`, which supplies every backed-up source path. |
| `staging_root`, `reports_root` | Existing owner-only directories, separate from each other and from every backed-up source. Staging holds temporary copies and `backup.lock`. Reports holds receipts. |
| `kopia_binary` | Absolute path to Kopia. |
| `source_identity` | Kopia source name shared by all snapshots. Keep the existing value unchanged for existing backup sets (`backup.example.json` uses `scout@workflow:/pocketbase` as a template for new repositories). |
| `lan_machine`, `repository.lan_endpoint`, `repository.tailscale_endpoint` | The host named by `lan_machine` uses `lan_endpoint`. Every other host uses `tailscale_endpoint`. Both are `host:port` S3 API endpoints. |
| `repository.bucket`, `repository.prefix`, `repository.region` | Repository bucket, optional prefix and region. |
| `repository.tls` | `true` uses HTTPS with certificate verification. `false` uses plain HTTP, leaving Kopia's repository encryption as the only transit protection. |
| `repository.unique_id` | Expected Kopia repository unique ID. Any other repository is refused. |
| `repository.password_reference`, `repository.access_key_reference`, `repository.secret_key_reference` | `op://VAULT_ID/ITEM_ID/field` references. |
| `credential_reader` | `op` and `security` binary paths and the Keychain service name, matching the workflow settings. |
| `retention` | Kopia keep counts applied to `source_identity` on each run (`daily` must be at least 1). |
| `maintenance` | `owner` must match the repository's maintenance owner. With `enabled: true`, each verified backup ends with a full Kopia maintenance run at full safety. |
| `restore_drill` | `root` is an owner-only directory separate from sources, staging and reports. `port` must be free and differ from the service port. `label_prefix` names the clone. |
| `schedule` | Optional schedule metadata (`null` in the template). The script never creates or manages a schedule. |
| `verification`, `readiness` | Keep the template values. `readiness.probe_interval_ms` sets how often startup readiness is polled. |

Credentials reach Kopia only through its child-process environment and are never written to the configuration file, command arguments or receipts.

## Run a backup

Pause workflow writes first. The service stops briefly, and any state change during the run fails verification.

```sh
node plugins/literature-scout/pocketbase-pilot/scripts/kopia-backup.mjs ABS_BACKUP_CONFIG
```

The run:

1. Acquires `backup.lock` in `staging_root`, connects to the repository, checks its ID, encryption and maintenance settings, and applies the retention policy.
2. Captures the authenticated workflow state, unloads the LaunchAgent, makes a hash-checked stopped copy and reloads the LaunchAgent. It waits with no deadline for a new process and a fresh startup line in the service log, then checks that the workflow state is unchanged.
3. Uploads the generated bundle as a pinned snapshot.
4. Restores that snapshot through a second connection with an empty cache, compares every file with the staged copy and checks the service state again.
5. Removes the pin, runs maintenance if enabled, removes its own staging directory and lock, and prints the `snapshot_id` and `root_id`.

The generated bundle holds `stopped-copy/` (the format the [restore tools](REPRODUCING.md#restore-to-an-isolated-copy-first) read), `expected-state.json` (the pre-backup workflow state), a copy of the backup configuration and `bundle-manifest.json`.

Once the run starts, each phase writes a numbered receipt named `RUN_ID-NN-PHASE.json` to `reports_root`. Kopia applies retention when later snapshots are created. A snapshot that fails verification stays pinned.

## If a run fails

The command prints `backup_failed` and exits nonzero. Argument, config, execution-host, preflight and existing-lock failures exit before any phase receipt is written. A failure after startup writes an `attention-required` receipt with one of two actions:

- `correct_early_failure_before_retry`: failed before modifying the repository (setup, credentials or initial connection). Staging is kept and the lock is released. Fix the cause and run again.
- `reconcile_service_repository_and_staging_before_retry`: staging and the lock are kept, and nothing is retried. Before running again:
  1. Check that the service is loaded and healthy, and reload it if not.
  2. Check the repository for a snapshot whose description contains the run ID and confirm whether the upload completed.
  3. Remove `backup.lock` only after the process it names has exited, and keep the staging directory until step 2 is settled.

If the service hangs during startup, the run stays waiting after its `awaiting-service-readiness` receipt with the lock held.

## Restore drill

Run a drill after the first backup and whenever you want to verify a snapshot end to end. `ROOT_ID` is the `root_id` from that backup's `complete` receipt.

```sh
node plugins/literature-scout/pocketbase-pilot/scripts/kopia-restore-drill.mjs ABS_BACKUP_CONFIG ROOT_ID
```

The drill creates `drill-UUID` under `restore_drill.root`, restores the bundle with a fresh cache, checks both manifests and builds a stopped clone on `restore_drill.port`. It then runs `verify-restored-copy.mjs`, which starts only that clone on loopback, compares its authenticated workflow state with `expected-state.json` and stops it. Nothing is registered with `launchd`, and active settings and data stay unchanged.

A successful drill writes `complete.json` and an `application-verification.json` with `status: "verified"`. A failure after creating the drill directory writes `attention-required.json` (confirm no clone process is still running before retrying). Argument, config, host, preflight and port checks fail before creating a drill directory. The drill directory is kept for review either way; delete that single `drill-UUID` directory yourself when done.

## Tests

The full verification gate in [Tests and acceptance](REPRODUCING.md#tests-and-acceptance) runs `kopia-backup.test.mjs`, `kopia-restore-drill.test.mjs` and `backup-service.test.mjs`. Both Kopia test files use `backup.example.json` as a fixture with injected runners and contact no remote storage. When `READCUBE_KOPIA_TEST_BINARY` is set to an absolute Kopia binary path, `kopia-backup.test.mjs` also drives the real Kopia CLI locally against a temporary filesystem repository.
