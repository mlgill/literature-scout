# Source, installation and configuration

The maintained source is `plugins/literature-scout/skills/discovery-intake` in this repository. PocketBase schema, hooks and service-management scripts are in `plugins/literature-scout/pocketbase-pilot`. An example non-secret Mac configuration is committed under `plugins/literature-scout/config/example-mac`. Keep passwords, tokens, databases, papers, receipts and exports outside Git.

## Settings file

Commands read the private settings file at the absolute path in `READCUBE_WORKFLOW_SETTINGS` when that environment variable is set; otherwise they read `workflow-settings.json` beside `SKILL.md`. For plugin installs and source checkouts, keep private settings outside the replaceable skill directory and point that variable to their absolute path. The standalone installer below writes the adjacent file; its installation and remote-client checks inspect that installed file. An explicitly set empty, relative, missing or invalid path fails without falling back. Neither the service host's configuration nor `workflow-settings.example.json` is selected silently.

A new user setting up the full workflow makes the private settings file from `workflow-settings.example.json`, the template beside `SKILL.md`, and replaces every value (Zotero filing uses a smaller subset; see [Zotero filing](zotero-filing.md)). `plugins/literature-scout/config/example-mac/` is a filled-in sample of the service-host files: its `workflow.json` shows a completed settings file, and the adjacent `deployment.json` and `provision.json` show the service and account-provisioning configuration. Missing fields are not defaults.

A client on another computer can use the PocketBase service on the service host without installing or hosting PocketBase locally. Supply a separately reviewed settings file with the approved private HTTPS service origin, restricted workflow account references, that computer's credential reader, and its own private run/download/baseline paths. Do not copy the service host's loopback origin or absolute paths onto the client. Missing reachability or authentication fails closed; never silently switch to local files. The service host's configuration remains authoritative only for that host. Native credential approval still applies.

Use a directory named `discovery-intake` for a standalone installation, and avoid loading the same skill from both a plugin and a standalone copy.

## Minimal remote client

The client needs Node.js 22.18 or later, a checkout of this repository, the approved native
1Password CLI/Keychain integration, and network access to the service host.
Configure other research connectors only as needed for the requested work.

For an existing client, retain its reviewed settings file, endpoint,
account references, credential binary paths and local state paths. An upgrade
passes those exact bytes to the installer below; it does not generate a new
machine configuration. If configuring a new computer, supply every field in
`workflow-settings.example.json` explicitly. Its loopback URL and placeholder
paths/IDs are examples, not a usable remote-client profile. Keep that computer's
private settings and state outside Git. Obtain any missing approved configuration
through the existing local setup; do not copy a service-host database, service token,
browser profile or private receipt directory.

Select the remote-client check explicitly after installation:

```text
node INSTALLED_SKILL_DIRECTORY/scripts/remote-client.mjs ABSOLUTE_INSTALLED_SKILL_DIRECTORY APPROVED_HOME_HTTPS_ORIGIN
```

Use the exact approved service host origin with no trailing slash. The check
compares it with the installed settings, rejects local/loopback URLs and file
storage, checks the installed files and settings against the manifest, validates the topic
vocabulary, and checks the configured credential executables without running them.
It preserves the settings bytes and does not read credentials, call the network,
start a service, provision an account, migrate state or create a schedule. These
remote-only restrictions do not change the service host's valid loopback setup.

A successful result is an offline configuration check. On the target computer,
separately verify the selected library connection's live status and an authorized
read-only discovery snapshot through `scripts/workflow-state.mjs snapshot
NEW_PRIVATE_JSON`. This needs that computer's approved credential access and service
host reachability. Authentication or network failure stops the operation; no
local server or file-storage fallback is selected. Keep the private snapshot local.

The credential reader is included with this skill. It uses the configured macOS security and 1Password binaries and the existing Keychain entry named by `credential_reader.keychain_service`; there is no built-in name. It forwards the service token only to the 1Password child process. A denied or unavailable Keychain read stops; installation does not create credentials or broaden vault access.

From the checkout root, install with four absolute paths:

```text
node plugins/literature-scout/scripts/install-discovery-skill.mjs SOURCE_SKILL_DIRECTORY INSTALLED_SKILL_DIRECTORY EXISTING_REVIEWED_SETTINGS_FILE NEW_PREVIOUS_INSTALL_BACKUP
```

The backup path must not exist yet, and its parent directory must already exist, be owned by you, and grant no access to group or others (mode 700). The installer creates neither; it stops with `backup_parent_directory_missing` or `backup_parent_directory_not_private` before changing anything. Create the parent once, for example:

```text
mkdir -m 700 /ABSOLUTE/PATH/TO/discovery-skill-backups
```

Then pass a new path inside it, such as `/ABSOLUTE/PATH/TO/discovery-skill-backups/2026-01-15`, as the backup argument. The parent of `INSTALLED_SKILL_DIRECTORY` must also exist (`install_parent_directory_missing`) and must be owned by you and not writable by group or others (`owned_install_parent_required`).

Upgrading a settings file from 0.1.1: add `"seed_tag": null` to every entry of `composition.collector.topics`, or a tag name for a topic that should take its recommendation seeds from a tag, in which case that topic's `list` must be `null`. Until then the check reports `topic_seed_tag_missing` with each topic's setting path.

To check a settings file without installing anything, run `node scripts/check-settings.mjs ABSOLUTE_SETTINGS_FILE` from this skill's directory. It applies the same check as the installer and the remote-client check (schema, placeholders, storage backend, topic vocabulary, and that the credential executables exist), prints one JSON line on success or one line per kind of problem naming each setting, and reads no credential and contacts nothing.

The installer verifies source hashes and settings, preserves an existing installation in the named new backup, and refuses unknown installed files. It does not restart the app, install the MCP, start PocketBase, create accounts, or alter the library. Preserve its installation manifest; its `source` identifies the checkout that supplied this installation. Read `plugins/literature-scout/pocketbase-pilot/REPRODUCING.md` in that checkout before database setup or recovery. The installed skill does not contain the database-management package.

## Test the source

```text
node --test plugins/literature-scout/skills/discovery-intake/scripts/*.test.mjs
node --test plugins/literature-scout/scripts/save-intake-baseline.test.mjs plugins/literature-scout/scripts/install-discovery-skill.test.mjs plugins/literature-scout/scripts/portable-client.test.mjs
uv run plugins/literature-scout/scripts/test-discovery-rank.py
uv run plugins/literature-scout/scripts/test-discovery-feeds.py
```

The last suite preserves the historical feed collector; passing it does not activate feed discovery. PocketBase acceptance additionally requires an explicit pinned binary and coordinator source path, as shown in the reproduction runbook. No test requires production credentials, purchases, or live library writes.
