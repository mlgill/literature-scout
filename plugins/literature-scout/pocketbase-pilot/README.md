# Optional workflow-state service

This directory holds an optional PocketBase service for shared, version-checked workflow state in [coordinated intake](../skills/discovery-intake/references/coordinated-intake.md): interest-profile revisions, immutable intake and download history, and the evidence payloads those events cite. Appends and profile updates check the current version and refuse stale writes.

Public discovery (seed-paper and topic searches) and Zotero filing do not need this PocketBase service (Zotero filing uses the local Zotero MCP server instead). Skip this directory unless your settings select `workflow_state.storage.backend: "pocketbase"`.

The library provider stays authoritative for papers, tags and attachments. Events and evidence payloads stored in this database can include paper identifiers and metadata, while attachments, downloaded documents and full local run receipts stay outside the database.

| Guide | Covers |
| --- | --- |
| [REPRODUCING.md](REPRODUCING.md) | Setup, local backup, isolated restore verification and tests |
| [BACKUPS.md](BACKUPS.md) | Encrypted off-device backups and the restore drill |
| [Example configuration](../config/example-mac/README.md) | One complete set of configuration files |

## Host requirements

This pinned build targets macOS on Apple silicon: `runtime-lock.json` pins PocketBase 0.40.4 for `darwin`/`arm64` by SHA-256, and the service scripts manage a `launchd` LaunchAgent. You also need Node.js 22.18 or later, the 1Password CLI (`op`) and the macOS Keychain. PocketBase is pre-1.0, so a different version or platform requires updating `runtime-lock.json` and re-running [verification](REPRODUCING.md#tests-and-acceptance).

## Operation and access

`deployment.mjs` renders the LaunchAgent plist from `deployment.json` to bind PocketBase to loopback (`127.0.0.1`) with `--automigrate=0` and `--hooksWatch=0`. `deployment.example.json` and `provision.example.json` are loopback-only example templates and are not loaded automatically.

Inspect, unload and reload the service with the `uid`, `label` and `plist` from `deployment.json`:

```sh
launchctl print gui/UID/LABEL
launchctl bootout gui/UID/LABEL
launchctl bootstrap gui/UID ABS_PLIST
```

Killing the supervised process only causes `launchd` to restart it. Unload the job before copying or replacing the database so only one process writes to it.

Every data collection has `null` API rules, blocking generic record access. Clients authenticate as an active account in `discovery_workflows` and call only the scoped snapshot, append and profile routes in `pb_hooks/workflow.pb.js`, which reject superuser tokens. Use the superuser for administration only, and change profile or history data through the [workflow commands](../skills/discovery-intake/references/coordinated-intake.md#user-directed-profile-changes).

On the host, the admin UI is at `http://127.0.0.1:PORT/_/`. For remote clients, place your own private HTTPS origin in front of the loopback port and add it to `origins` in `deployment.json` (the validator accepts HTTPS origins and loopback HTTP only). Remote client setup is in [installation.md](../skills/discovery-intake/references/installation.md#minimal-remote-client).

## Optional LAN proxy

`scripts/install-lan-proxy.mjs` installs a separate LaunchAgent that forwards plain HTTP from one private IPv4 address to the loopback service without restarting PocketBase. Copy `../config/example-mac/lan-proxy.json`, set `listen_url` and `launch_path`, then run from the repository root with a new backup directory inside an existing owner-only parent:

```text
node plugins/literature-scout/pocketbase-pilot/scripts/install-lan-proxy.mjs ABS_LAN_PROXY_CONFIG NEW_ABSOLUTE_BACKUP_DIRECTORY
```

The installer saves previous proxy files in the backup, waits without a deadline for a previous registration to unload, and rolls back if deployment fails. It reports `proxy_deployed_health_unverified`, so check `/api/health` on the LAN address afterward. WebSocket upgrades are not forwarded. To disable it, run `launchctl bootout gui/UID/PROXY_LABEL` and delete its plist.

## Recovery rules

- Keep one writer. Unload the LaunchAgent before copying or replacing the database, and never sync a live SQLite database between hosts.
- Recover from a verified stopped backup checked in an isolated clone first ([REPRODUCING.md](REPRODUCING.md#restore-to-an-isolated-copy-first)). JSON exports do not rebuild accounts or the versioned head.
- Never edit applied migration files. PocketBase does not rerun them.
- Never switch `workflow_state.storage.backend` back to `files` after database writes without reconciling later writes. Clients do not fall back to files on errors.
- Treat database backups as sensitive: they contain password hashes, token keys and private workflow state.
