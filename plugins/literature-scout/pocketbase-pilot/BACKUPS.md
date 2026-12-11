# PocketBase and workflow backups

Scope: stopped PocketBase database, deployed runtime/code, credential-reference settings, installed coordinator, and the additional workflow-state directories listed in the existing deployment configuration. This is **not** a full ReadCube library/PDF backup.

## Current deployment status — October 8, 2026

The first MinIO backup, fresh-cache file restore and isolated application restore passed. Native full maintenance and exact retention readback also passed. Daily Codex heartbeat `readcube-pocketbase-backup` is enabled for a configured daily time; maintenance is enabled after verified backups. **The first scheduled run has not yet been observed.**

The initial verified snapshot has root `k45e52fe18490b8439b6701220ec8de11`. Routine staging was removed after verification. After acceptance, the successful first drill's request, completion and application-verification reports were copied byte-for-byte into the configured reports directory, and only that drill's temporary restore/clone directory was removed. Recovery remains available from the verified MinIO snapshot; unrelated recovery copies were not changed.

## Plan and acceptance gates

1. Verify NAS MinIO LAN/Tailscale access, the exact S3 bucket, the dedicated repository-password item, and the explicitly authorized existing MinIO credential references in the approved vault.
2. Create one encrypted Kopia repository in the user-selected MinIO bucket `example-readcube-pocketbase`, using a separate Kopia configuration. Record its exact repository ID in the central backup configuration. Disable automatic maintenance during acceptance. Do not reuse the user's unrelated default Kopia repository or the superseded empty SFTP repository.
3. Run the one-shot backup below. Check the exact uploaded snapshot through a fresh-cache full restore, manifest hashes and authenticated source-service parity. Only then remove owned local staging.
4. Run the existing `deployment.mjs restore-copy` and `verify-restored-copy.mjs` acceptance against a restored snapshot, on an isolated port and without promoting the clone. This first-use drill establishes application-level recovery beyond file integrity.
5. After acceptance, enable the user-approved daily schedule and 14 daily / 8 weekly / 12 monthly retention. Read back the installed schedule and observe a scheduled run separately; manual success does not prove unattended execution. Scheduler installation is separate from this one-shot tool.

## One obvious configuration

Keep the operational file named **`readcube-backup.json`** in the private deployment configuration directory, derived from `readcube-backup.example.json`. The current single operational copy is `/Users/example/.local/state/readcube-kopia/readcube-backup.json`. Invoke it explicitly:

```sh
node plugins/literature-scout/pocketbase-pilot/scripts/kopia-backup.mjs /ABSOLUTE_PRIVATE_CONFIG/readcube-backup.json
```

It owns backup settings: Kopia binary, staging/reports roots, stable source identity, host-to-network routing, MinIO endpoints/bucket/prefix/region, explicit HTTP/TLS selection, repository identity, vault references, verification and retention. `schedule: null` explicitly means platform/time remain undecided; the tool cannot silently select a time or install a scheduler.

`execution_host` is required and must match the invoking machine's exact OS hostname; the current host is `example-mac.local`. Both backup and restore-drill entry points reject a mismatch before filesystem preflight, credentials, service control or repository access. Missing execution ownership also fails closed. `lan_machine` is a separate network-route selector: it does not authorize execution. A database move requires an explicit execution-host update alongside the existing deployment/service configuration and verification, not a silent fallback to another host.

Scheduled backups and other host maintenance belong to a separate maintenance project, not the research chat. ReadCube owns the backup engine and its restore tests; the maintenance project's wrapper passes this same central configuration to the installed ReadCube engine. It must not copy the engine, introduce a second configuration, or reimplement snapshot, retention or cleanup logic. Installing this package does not change chat ownership or create a schedule; those integration changes are managed separately.

### Scheduling, after live backup acceptance

Daily frequency is approved. Deployment uses a Codex heartbeat at a configured daily time. During preparation the explicit metadata was:

```json
{"enabled":false,"kind":"codex-heartbeat","time_zone":"Etc/UTC","hour":4,"minute":30,"automation_id":null}
```

Supported `kind` values are `launchd` and `codex-heartbeat`. Frequency is daily. The one-shot command accepts either metadata shape but **never installs, enables, disables or waits for a schedule itself**. An explicit manual or scheduler invocation still runs when `enabled: false`; that field records scheduler deployment state, not a manual-run prohibition. Set `enabled: true` only after the chosen external scheduler is installed and its exact time, timezone and command are read back. An enabled heartbeat also requires its actual returned `automation_id`; the tool does not invent one.

For launchd, use the absolute Node binary, absolute script and this sole configuration path. Confirm the host's local timezone matches the configured timezone before mapping the daily time to `StartCalendarInterval`; do not silently translate it. Do not use `KeepAlive` to retry failed backups. Native operation requires the same logged-in-user Keychain/vault availability as the manual test.

For a Codex heartbeat, invoke the identical one-shot command and configuration; do not independently reimplement snapshots, retention or cleanup in the automation prompt. Treat a retained lock or failed receipt as required user attention, not permission to delete the lock, restart the service, or repeat an uncertain upload. Match the central timezone/time exactly and stay quiet on unchanged, non-actionable state; notify meaningful failure or required user action. This metadata does not create a heartbeat or authorize a second scheduler.

Acceptance: verify there is exactly one matching scheduler, read back its absolute command/config path and daily local time, confirm config metadata matches, then observe an actual scheduled run's completed receipt and cleared staging. A passing manual run or successful schedule installation alone is not scheduled-run acceptance. Schedule changes and backup data location changes remain separate operations.

`deployment_config` is a reference to the existing authoritative deployment file, not a duplicate set of database paths. Relocation on a Mac means changing the deployment configuration/service definition and verifying them together; the backup follows that reference. Moving the configuration file itself requires changing just `deployment_config` here. Moving to a non-launchd host requires a new consistent-snapshot service adapter; changing paths alone does not make the current Mac service controller portable. Never copy live SQLite files or run two authoritative databases.

Use private mode-0700 staging and report roots **outside every backed-up source**, for example `/Users/example/.local/state/readcube-kopia/staging` and `/Users/example/.local/state/readcube-kopia/reports`. The validator rejects overlapping paths, symlinked roots, unknown keys, absent parameters and unbound repository IDs. The example deliberately contains invalid placeholders until provisioning is verified.

On the exact Node/OS hostname `example-mac.local`, connect to `192.0.2.44:9100`; every other hostname uses `198.51.100.96:9100` through Tailscale. These are MinIO S3 API endpoints, not the console. There is no fallback to a public DNS name or alternate network. The user explicitly approved HTTP over the local network with Kopia repository encryption; `tls: false` records that decision. When `tls: true`, TLS verification remains enabled; there is no insecure certificate bypass. Tailscale encrypts the remote-host transport.

The repository password and existing MinIO S3 credentials are fetched through the approved Keychain-backed vault reader and passed only in the short-lived Kopia child's environment. The user explicitly authorized these existing credentials instead of a new restricted key; their permissions may extend beyond this bucket. The wrapper still selects only the configured bucket and exact repository ID, but this is not a bucket-scoped credential boundary. Credentials are never put in command arguments, configuration, reports or a persistent/general shell environment. Explicit empty S3 credential flags prevent Kopia's CLI from serializing environment credentials; its backend uses the environment credential provider instead. The generated connection config is checked for accidental credential persistence and a newly generated secret-bearing config is removed even after a failed connection. Each connection explicitly disables repository-password persistence and file/content logging. The unrelated default Kopia configuration is never read or changed.

## Backup sequence and retention

An exclusive local lock serializes runs. The wrapper connects to the exact encrypted repository before stopping anything, records an authenticated workflow-state snapshot, and uses `backup-service.mjs` to unload the verified LaunchAgent, make the stopped copy, and reload the service. The existing copy routine rejects source changes and verifies its manifest.

The uploaded bundle contains `stopped-copy/` (the existing verified recovery format), `expected-state.json` (authenticated pre-backup state for the clone parity test), `readcube-backup.json` (this non-secret configuration), and `bundle-manifest.json`. Thus losing the source Mac does not lose the configuration or expected recovery state. Pass the restored `stopped-copy/` path to existing deployment/recovery tools.

Kopia uses a stable source identity (`readcube@workflow:/pocketbase`) despite unique staging paths. It performs native encryption, deduplication and versioning; the wrapper does not invent a backup storage format. Changed database blocks may deduplicate differently from logical database changes, so “incremental” does not promise a byte-perfect minimum transfer size.

After reload, readiness requires a fresh startup marker appended to the same service log and a changed, running launchd PID. The explicit `readiness.probe_interval_ms` is a probe cadence, not a deadline: no timeout or repeated restart is introduced. Log replacement/truncation, an unregistered service, or a reported nonzero exit fails closed. A service hung during startup leaves an `awaiting-service-readiness` receipt and the lock intact until manual intervention. Once ready, source health, anonymous-access denial and authenticated workflow state are checked before upload, and again before cleanup. Each uploaded snapshot is pinned until verified. A second connection with an empty cache restores the exact returned root object ID into a new directory. Both the manifest and every restored file must match the staged snapshot. Any concurrent workflow change fails the state comparison conservatively.

Only verified snapshots have their temporary pin removed, making them eligible for the explicitly configured Kopia retention policy. Kopia applies retention during subsequent snapshot creation; daily, weekly and monthly retention categories overlap rather than adding to an exact snapshot count. Failed or unverified snapshots stay pinned for investigation.

The central `maintenance` object controls physical reclamation separately. Keep `enabled: false` until the initial application-level restore is approved; this gate is now complete for the current deployment. Every connection checks the exact configured maintenance owner and verifies Kopia's automatic quick/full cycles are disabled. When enabled, the wrapper invokes native `maintenance run --full --safety=full` only after restore verification and unpin readback, never with `--force`. This uses Kopia's own garbage collection and safety windows; expiry of an old snapshot does not promise immediate removal of its stored bytes. A failed maintenance command retains staging and the lock for reconciliation. Moving the repository's maintenance owner is a separate explicit setup action, not something the runner steals or infers.

Finally the tool removes only the new run directory after ownership, canonical path, inode and file-type checks, and releases its own lock. Reports remain outside staging as durable non-secret receipts. Successful removal covers the temporary stopped snapshot, verification restore, temporary Kopia connection files and caches. No existing local recovery copies are deleted.

## Failure and crash recovery

On any unsuccessful operation, staging and the lock remain. Raw child output and secrets are not written to receipts. No create, restore, service-stop, unpin or deletion is automatically retried, and no timeout is added. Inspect the numbered private receipts to determine the last completed phase.

Before retrying: verify the exact launchd service and its health; inspect the recorded snapshot/root IDs and pins in the dedicated repository; decide whether the previous upload committed; verify or retain staged evidence. Remove a stale lock only after confirming its owning process is gone and reconciling the previous outcome. Do not delete an uncertain upload or unverified staging merely to clear an error. A crash after verification or cleanup may require reconciling receipts even though the remote snapshot is already safe.

## First-use application restore drill

After the first verified upload, obtain its exact `root_id` from the completed backup receipt. Ensure the central `restore_drill.root` exists as a private owned directory, separate from production inputs, staging and reports. The configured port must differ from production and must be unused. Run from the checkout, replacing the root ID with that exact receipt value:

```sh
node plugins/literature-scout/pocketbase-pilot/scripts/kopia-restore-drill.mjs /Users/example/.local/state/readcube-kopia/readcube-backup.json kEXACT_ROOT_ID_FROM_RECEIPT
```

The drill makes a unique directory, fresh cache and restore under the configured root; validates the complete bundle manifest and existing stopped-copy manifest; calls `deployment.mjs`'s `restoreCopy` with the configured isolated port and a unique label; then runs the existing `verify-restored-copy.mjs` against bundled `expected-state.json`. The verifier starts only its own loopback clone and terminates that child in its `finally` handler on success or failure. It does not register launchd, alter active settings, promote the clone, or change production data. No timeout is added.

Success requires `application-verification.json` with `status: verified` and the drill's `complete.json`. The script initially retains the restored bundle, stopped clone, requested root ID, port/label, and application report for review. Failed or unreviewed drills retain the entire directory plus an attention receipt; check for an orphan clone process if the supervising process was externally killed. After successful review, preserve the non-secret request/completion/application reports in `reports_root`, verify those copies byte-for-byte, then remove only the exact owned `drill-<UUID>` directory after checking its root ID and confirming no process is using the clone. The first accepted drill was cleaned up this way. Never remove the configured root, unrelated recovery copies or MinIO snapshots as part of drill cleanup.

## Tests

```sh
node --test plugins/literature-scout/pocketbase-pilot/scripts/kopia-backup.test.mjs plugins/literature-scout/pocketbase-pilot/scripts/kopia-restore-drill.test.mjs plugins/literature-scout/pocketbase-pilot/scripts/backup-service.test.mjs
```

These use disposable fixtures and injected command runners. They cover explicit configuration, transport selection, credential isolation, stable source/pins, full-restore success, ambiguous uploads, restore/parity/manifest/unpin failures, retained locks, overlap and symlink guards. Set `READCUBE_KOPIA_TEST_BINARY=/opt/homebrew/bin/kopia` to include the real-CLI disposable filesystem-repository test; it validates snapshot/policy/restore/unpin JSON contracts without accessing the NAS. These tests do not claim live MinIO or scheduled-run acceptance.
