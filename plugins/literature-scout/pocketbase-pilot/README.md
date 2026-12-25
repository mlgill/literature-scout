# ReadCube PocketBase pilot

For current source-controlled setup, backup and recovery, use [REPRODUCING.md](REPRODUCING.md). The sections below describe the service's layout, access and cutover from file storage. Preserve the running service and the accepted baseline (`workflow_state.accepted_baseline`) when recreating the setup. Do not rerun the initial import against the active database.

For encrypted incremental NAS backups, the central configuration and staged rollout plan are in [BACKUPS.md](BACKUPS.md). Full ReadCube library backup remains out of scope.

After a verified cutover from file storage, this service is the authoritative discovery workflow-state store. It is reached locally on the service host and from other computers through private HTTPS, such as a Tailscale Serve route. ReadCube remains authoritative for library records and attachments. Original preference/history files are retained read-only for recovery; they are not a writable mirror. Private run receipts and downloaded documents remain outside the database.

## Data and service boundaries

- The active pilot database is a distinct copy of the validated restore database, in the `data` directory named by `deployment.json`.
- Keep the validated stopped restore copy separate and untouched. Do not serve from or modify this backup.
- Private state is kept outside the repository with owner-only directory/file permissions. Do not copy credentials, live library data, or generated exports into Git.
- An example of the non-secret policy and Mac deployment configuration is in `../config/example-mac`; a private copy filled in for the machine is verified byte-for-byte against its runtime copies. This does not make database backups non-secret: they include authentication hashes/token keys and private research state.
- Keep PocketBase bound to the loopback port in `deployment.json` (`127.0.0.1:8091` in the example). Where the user has authorized a Tailscale Serve route, it proxies private HTTPS to that address; do not enable Funnel, router forwarding, public exposure or a second discovery runner.
- The user LaunchAgent named by `plist` in `deployment.json` (`/Users/example/Library/LaunchAgents/com.example.pocketbase-pilot.plist` in the example) starts PocketBase at login and restarts an exited process. It does not guarantee availability while the Mac is asleep, powered off or logged out. It has no dependency on Tailscale for local startup.

Manual recovery command, only after unloading the LaunchAgent to avoid a second writer. It is shown with the example `deployment.json` paths and origins; use your own:

```sh
/Users/example/.local/state/readcube-discovery-intake/pocketbase-pilot/bin/pocketbase serve \
  --http=127.0.0.1:8091 \
  --dir=/Users/example/.local/state/readcube-discovery-intake/pocketbase-pilot/data \
  --migrationsDir=/Users/example/.local/state/readcube-discovery-intake/pocketbase-pilot/migrations \
  --hooksDir=/Users/example/.local/state/readcube-discovery-intake/pocketbase-pilot/hooks \
  --publicDir=/Users/example/.local/state/readcube-discovery-intake/pocketbase-pilot/public \
  --automigrate=0 \
  --hooksWatch=0 \
  --origins=http://127.0.0.1:8091,http://localhost:8091,https://example-mac.tailnet.example
```

On the service host, open `http://localhost:8091/_/` (or `http://127.0.0.1:8091/_/`). Other computers use the private HTTPS origin (`https://example-mac.tailnet.example/_/` in the example). Local access does not depend on Tailscale, MagicDNS or internet connectivity. PocketBase authentication and collection rules still apply to tailnet clients.

### Additional LAN access

Add a LAN endpoint only when the user asks for one. It is the `listen_url` in `lan-proxy.json` (`http://192.168.0.10:8091` in the example), with the admin dashboard at `/_/` on the same origin. A separate Node HTTP proxy listens on that exact LAN address and forwards to the existing loopback PocketBase process. The discovery skill continues using `http://127.0.0.1:8091`; its HTTPS-or-loopback client validation, PocketBase deployment configuration and Tailscale route are unchanged. LAN access uses HTTP; use the existing Tailscale HTTPS address for encrypted access.

An example proxy configuration is `../config/example-mac/lan-proxy.json`; copy it and fill in the machine's values. From the checkout root, deploy or redeploy it with explicit absolute configuration and a new backup directory whose parent already exists:

```text
node plugins/literature-scout/pocketbase-pilot/scripts/install-lan-proxy.mjs ABS_CONFIG_DIRECTORY/lan-proxy.json NEW_PRIVATE_BACKUP_DIRECTORY
node --test plugins/literature-scout/pocketbase-pilot/scripts/lan-proxy.test.mjs plugins/literature-scout/pocketbase-pilot/scripts/install-lan-proxy.macos.test.mjs
```

The installer preserves previous proxy files, copies the maintained script into the private runtime directory, and registers `com.example.pocketbase-lan-proxy` as a RunAtLoad/KeepAlive LaunchAgent. The job runs `/usr/bin/env node` with the explicitly configured `launch_path`; it does not pin a Node version or executable location. The example configuration's `launch_path` searches `/usr/local/bin` before Homebrew so the official Node installer can supply the default runtime. The installer checks that `node` resolves in that environment before stopping anything. Terminal shell startup files do not configure launchd's environment.

For a loaded proxy, the installer verifies the registered arguments against the saved configuration and verifies the saved plist is suitable for restoration. Legacy `node_binary` configurations are accepted only for identifying and restoring the previous deployment. It then unloads and bootstraps only this proxy so changes to arguments or PATH take effect. Registration is read back; deployment errors restore the previous files and registration, or explicitly report that recovery is required if restoration cannot be verified. The result remains `proxy_deployed_health_unverified` until the checks below pass. It does not restart PocketBase or change its database, credentials, collection rules, Tailscale settings or the discovery workflow. The listener rejects wildcard/public addresses and forwards only to an explicit loopback upstream; bodies and realtime SSE responses are streamed. WebSocket upgrades are unsupported; PocketBase realtime uses SSE.

Verify LAN `/api/health` and `/_/` return 200, anonymous `/api/collections` remains 401, and localhost/Tailscale health still succeeds. Check `lsof -nP -iTCP:8091 -sTCP:LISTEN` for separate listeners on the loopback address and the configured LAN address. The exact address must remain assigned to the service host; an address change requires an explicit configuration update and redeployment.

The installer waits for `launchctl print` to confirm that a booted-out registration has disappeared before replacing files or bootstrapping. It checks the expected job identity on each inspection, including during rollback. This wait has no deadline: a job that remains registered leaves the installer waiting with its current files intact.

Inspect with `launchctl print gui/501/com.example.pocketbase-lan-proxy`. Disable only LAN access with `launchctl bootout gui/501/com.example.pocketbase-lan-proxy` and remove its plist from `~/Library/LaunchAgents` to prevent loading at next login. Wait for the registration to disappear before restoring saved proxy files and bootstrapping its plist to undo a redeployment. The existing database backup remains independent of this stateless proxy; recreate the proxy from this checkout after recovery only when LAN access is desired.

Configure the persistent Tailscale route with `tailscale serve --bg --https=443 http://127.0.0.1:8091`; inspect it with `tailscale serve status --json`. Disable only this route with `tailscale serve --https=443 off`. Do not reset other Tailscale services. To stop PocketBase, use `launchctl bootout gui/501/com.example.pocketbase-pilot`; reload with `launchctl bootstrap gui/501 /Users/example/Library/LaunchAgents/com.example.pocketbase-pilot.plist`. Killing a supervised process alone causes it to restart.

After configuring the route, verify that localhost and tailnet health checks return 200, that another computer reaches the HTTPS admin page while anonymous collection access is refused, and that the backend listener is loopback-only. Login startup does not by itself establish recovery after logout or reboot; test that cycle separately.

If the service moves to another host, such as a NAS, preserve two client routes: computers on the same LAN use the new host's verified fixed LAN address, without requiring Tailscale; remote computers use private tailnet HTTPS. Verify the new host's address, listener/firewall and access rules before deployment. Move one authoritative database with a verified stopped backup and disable the old writer; never synchronize a live database file between hosts. A host-specific tailnet hostname is not a portable service name, so establish the destination tailnet address and update clients during migration.

## Access and credentials

The pilot defines six collections: `profile_snapshots`, `profile_feedback`, `inferred_themes`, `evidence_blobs`, `intake_events`, and `download_events`. Their list, view, create, update, and delete API rules are all `null`, so ordinary API clients have no access. The bootstrap superuser bypasses those rules and has full administrative authority over every collection and record; it is not a workflow account and must not be used for automation or a client integration. Never assume the null API rules constrain a superuser.

The local administrator Login item is the one referenced by `admin_item_id` in the configured 1Password vault (`vault_id` in `provision.json`). Retrieve it through the normal 1Password app. Do not put its password in this repository, a shell command, an environment variable, a log, or chat. The bootstrap migration accepts credentials only from its standard input; it rejects an existing superuser and does not print credential values.

The separate workflow Login item in the same vault, titled by `workflow_title` in `provision.json`, authenticates against `discovery_workflows`. The installed discovery settings contain its reference IDs, never credentials. Active workflow accounts can use only `/api/readcube/workflow/snapshot`, `/append` and `/profile`; generic collection writes/deletes remain locked. The routes reject superuser tokens as workflow credentials. New appends require the exact expected history and profile versions. Profile changes use compare-and-swap and preserve prior snapshots. Direct admin editing of canonical history or derived feedback/theme rows is unsupported; use the validated workflow commands.

The installed client keeps PocketBase passwords and session tokens in memory. Its existing 1Password reader retrieves secrets through the established Keychain-backed, vault-scoped service-account helper; that helper passes only its own service-account token to the `op` child process. Provisioning uses native-approved `op` integration and an in-memory `/dev/stdin` template. No PocketBase credential is passed in command arguments or environment variables.

## Validation and remaining gates

Before use, validate the import manifest, rerun the offline tests, import only into a fresh private copy, export and compare exact evidence bytes, restore into another stopped copy, and confirm the source-file hashes are unchanged. For a running pilot, verify:

```sh
node plugins/literature-scout/pocketbase-pilot/scripts/offline-test.mjs \
  test-offline \
  /Users/example/.local/state/readcube-discovery-intake/pocketbase-pilot/bin/pocketbase
```

The synthetic recovery cases in that suite kill a dedicated migration process at an event-signalled point after an uncommitted fixture write, then assert rollback by exact export. Two migration processes are released from a start gate against the same fixture DB for same-payload and changed-payload replay; the test verifies safe results and byte-exact export after a serial retry. It does not claim to prove overlapping SQLite transactions: PocketBase/SQLite may serialize them or return a lock error. A path occupied by a regular file also exercises fail-closed behavior when the DB directory cannot be opened. These cases never touch the active pilot, backup, or real source files.

The separate `workflow-api-acceptance.test.mjs` suite exercises actual disposable servers with expired/invalid/inactive credentials, locked generic APIs, immutable replay/conflict, concurrent version checks, profile history, lost storage acknowledgements, unavailable service, file-backend parity and served stopped-copy restoration. Its binary and coordinator-directory environment variables are explicit non-secret test paths. These storage tests do not inject failures into live ReadCube/provider mutations or establish unattended discovery readiness.

Also verify the process is listening only on loopback, successful superuser authentication, rejection of anonymous collection and record requests, and that all six collection rules remain `null`. Keep the active data and backup copies separately private and stopped when the pilot is not being exercised.

Local background hosting, private Tailscale access, restricted workflow access and the discovery-state cutover are each enabled only at the user's request. Scheduled discovery, moving the service to another host, second-host workflow installation and cross-host synchronization are separate work. PocketBase is pre-1.0 and compatibility changes remain possible.

## Cutover verification and recovery

After cutover the installed coordinator reads the configured PocketBase backend (`workflow_state.storage.base_url`), with no file fallback or dual writes. Verify that the profile, intake events, download events and evidence blobs match the import manifest byte-for-byte, and that replaying archived inputs produces the same candidate decisions as the file backend; this is a regression check, not fresh discovery or a current-library absence check. Cutover imports no papers. Leave the original state contents unchanged, and make the profile/history files mode 0400 and their history directories mode 0500 to prevent accidental legacy writes.

Keep private recovery copies: a stopped backup taken before schema/account changes; one taken after account setup and cutover, containing the stopped database, hooks, migrations and credential-reference settings, with copy hashes checked against the stopped originals; and the cutover verification artifacts.

Use a full stopped-database backup to restore accounts, immutable revisions and versioned heads. The JSON exporter retains all profile revisions and the current head, but the legacy JSON import helper does not reconstruct a multi-revision head. Stop the LaunchAgent before database replacement and verify the selected backup in an isolated copy first. Never flip the workflow back to files after later database writes without reconciling those writes. Restoring legacy permissions alone does not make old files current.
