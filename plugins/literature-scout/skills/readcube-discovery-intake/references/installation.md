# Source, installation and configuration

The maintained source is `plugins/literature-scout/skills/readcube-discovery-intake` in this repository. PocketBase schema, hooks and service-management scripts are in `plugins/literature-scout/pocketbase-pilot`. An example non-secret Mac configuration is committed under `plugins/literature-scout/config/example-mac`. Keep passwords, tokens, databases, papers, receipts and exports outside Git.

A new user makes the private settings file from `workflow-settings.example.json`, the template beside `SKILL.md`, and replaces every value. `plugins/literature-scout/config/example-mac/` is a filled-in sample of the service-host files: its `workflow.json` shows a completed settings file, and the adjacent `deployment.json` and `provision.json` show the service and account-provisioning configuration. Missing fields are not defaults. Discovery commands first read the file named by `READCUBE_WORKFLOW_SETTINGS` if the variable is set, otherwise `workflow-settings.json` beside `SKILL.md`. For plugin installs and source checkouts, keep private settings outside the replaceable skill directory and set the variable to their absolute path. The standalone installer below writes the adjacent file; its installation and remote-client checks inspect that installed file. An explicitly set empty path, missing file or invalid file fails without falling back. Neither the service host's configuration nor the sample is selected silently.

A client on another computer can use the PocketBase service on the service host without installing or hosting PocketBase locally. Supply a separately reviewed settings file with the approved private HTTPS service origin, restricted workflow account references, that computer's credential reader, and its own private run/download/baseline paths. Do not copy the service host's loopback origin or absolute paths onto the client. Missing reachability or authentication fails closed; never silently switch to local files. The service host's configuration remains authoritative only for that host. Native credential approval still applies. If a managed computer is being used, the following may be required: use only the browser profile that already holds the organization's single sign-on session, as described in [internet access](internet-access.md).

## Minimal remote client

The client needs Node.js 22.18 or later, a checkout of this repository, the ReadCube plugin, the approved native
1Password CLI/Keychain integration, and network access to the service host.
The installed discovery skill includes its credential reader and a bundled
browser-policy payload; no separate `agent-access` installation is needed. Other research
connectors remain separately configured tools, as required by the requested work.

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
storage, verifies the installation and bundled policy hashes, validates the topic
vocabulary, and checks the configured credential executables without running them.
It preserves the settings bytes and does not read credentials, call the network,
start a service, provision an account, migrate state or create a schedule. These
remote-only restrictions do not change the service host's valid loopback setup.

A successful result is an offline configuration check. On the target computer,
separately verify the active MCP's `get_status`/`connect_readcube` and an authorized
read-only discovery snapshot through `scripts/workflow-state.mjs snapshot
NEW_PRIVATE_JSON`. This needs that computer's approved credential access and service
host reachability. Authentication or network failure stops the operation; no
local server or file-storage fallback is selected. Keep the private snapshot local.
If a managed computer is being used, the following may be required: use only the
browser profile that already holds the organization's single sign-on session, not
another browser, a browser launched by automation, or a copied profile, as
described in [internet access](internet-access.md).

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

## Updating the shared browser policy

`references/agent-access` holds the four browser-only policy files and `source.json`,
which records each file's SHA-256. The files are maintained in this repository. Do not
add personal account/browser configuration to them. After a reviewed change to one of
the files, record its new hash in `source.json`, then check the copy from the checkout root:

```text
node plugins/literature-scout/skills/readcube-discovery-intake/scripts/shared-access.mjs verify ABSOLUTE_DISCOVERY_SKILL_DIRECTORY
```

The check refuses a changed, missing or extra file, so an edited installed copy fails
the remote-client check. Managed-computer browser restrictions and research-specific
permissions stay in `references/internet-access.md` outside the shared payload.

Test the source independently of installed files:

```text
node --test plugins/literature-scout/skills/readcube-discovery-intake/scripts/*.test.mjs plugins/literature-scout/skills/readcube-discovery-intake/scripts/dimensions-pilot.test.ts
node --test plugins/literature-scout/scripts/save-intake-baseline.test.mjs plugins/literature-scout/scripts/install-discovery-skill.test.mjs plugins/literature-scout/scripts/portable-client.test.mjs plugins/literature-scout/scripts/shared-access.test.mjs
uv run plugins/literature-scout/scripts/test-discovery-rank.py
uv run plugins/literature-scout/scripts/test-discovery-feeds.py
```

The last suite preserves the historical feed collector; passing it does not activate feed discovery. PocketBase acceptance additionally requires an explicit pinned binary and coordinator source path, as shown in the reproduction runbook. No test requires production credentials, purchases, or live library writes.
