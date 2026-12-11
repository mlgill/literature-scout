# Source, installation and configuration

The maintained source is `plugins/literature-scout/skills/readcube-discovery-intake` in this repository. PocketBase schema, hooks and service-management scripts are in `plugins/literature-scout/pocketbase-pilot`. An example non-secret Mac configuration is committed under `plugins/literature-scout/config/example-mac`. Keep passwords, tokens, databases, papers, receipts and exports outside Git.

For a service-host Mac, a private copy of `plugins/literature-scout/config/example-mac/workflow.json`, filled in with exact paths and 1Password item references, is the authoritative policy and settings file. The adjacent `deployment.json` and `provision.json` hold the service and account-provisioning configuration. `workflow-settings.example.json` is only a template for other installations. Missing fields are not defaults. The installed skill reads its adjacent `workflow-settings.json`; checkout commands must set `READCUBE_WORKFLOW_SETTINGS` to an explicit configuration file. Neither the named Mac configuration nor the sample is selected silently.

A client on another computer can use the existing service-host PocketBase service without installing or hosting PocketBase locally. Supply a separately reviewed settings file with the approved private HTTPS service origin, restricted workflow account references, that computer's credential reader, and its own private run/download/baseline paths. Do not copy the named service-host Mac's loopback origin or absolute paths onto the second Mac. Missing reachability or authentication fails closed; never silently switch to local files. The service-host configuration remains authoritative only for its named host. Native credential approval and the managed computer's existing authenticated browser restriction still apply.

## Minimal remote client, including a managed computer

The client needs Node.js 22.18 or later, read access to the `mlgill/mlgill-agent-plugins`
catalog and `mlgill/readcube` source, the ReadCube plugin, the approved native
1Password CLI/Keychain integration, and network access to the existing service host.
The installed discovery skill includes its credential reader and a pinned
browser-policy payload; no separate `agent-access` installation is needed. Other research
connectors remain separately configured tools, as required by the requested work.

For an existing managed-computer client, retain its reviewed settings file, endpoint,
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
storage, verifies the installation and pinned policy hashes, validates the topic
vocabulary, and checks the configured credential executables without running them.
It preserves the settings bytes and does not read credentials, call the network,
start a service, provision an account, migrate state or create a schedule. These
remote-only restrictions do not change the named service host's valid loopback setup.

A successful result is an offline configuration check. On the target computer,
separately verify the active MCP's `get_status`/`connect_readcube` and an authorized
read-only discovery snapshot through `scripts/workflow-state.mjs snapshot
NEW_PRIVATE_JSON`. This needs that computer's approved credential access and service
host reachability. Authentication or network failure stops the operation; no
local server or file-storage fallback is selected. Keep the private snapshot local.
If institutional SSO is needed, use only its existing authenticated Edge session as
described in [internet access](internet-access.md).

The credential reader is included with this skill. It uses the configured macOS security and 1Password binaries and the existing `readcube-vault-reader` Keychain entry. It forwards the service token only to the 1Password child process. A denied or unavailable Keychain read stops; installation does not create credentials or broaden vault access.

From the checkout root, install with four absolute paths:

```text
node plugins/literature-scout/scripts/install-discovery-skill.mjs SOURCE_SKILL_DIRECTORY INSTALLED_SKILL_DIRECTORY EXISTING_REVIEWED_SETTINGS_FILE NEW_PREVIOUS_INSTALL_BACKUP
```

The installer verifies source hashes and settings, preserves an existing installation in the named new backup, and refuses unknown installed files. It does not restart the app, install the MCP, start PocketBase, create accounts, or alter the library. Preserve its installation manifest; its `source` identifies the checkout that supplied this installation. Read `plugins/literature-scout/pocketbase-pilot/REPRODUCING.md` in that checkout before database setup or recovery. The installed skill does not contain the database-management package.

## Updating the shared browser policy

`references/agent-access` is a generated browser-only dependency. Make reusable
policy changes in `mlgill/mlgill-agent-plugins/plugins/agent-access`, review and merge them
there, then sync from that immutable source commit. Do not hand-edit the copy or
add personal account/browser configuration upstream. From the ReadCube checkout:

```text
node plugins/literature-scout/skills/readcube-discovery-intake/scripts/shared-access.mjs sync ABSOLUTE_AGENT_PLUGINS_CHECKOUT FULL_REVIEWED_COMMIT ABSOLUTE_DISCOVERY_SKILL_DIRECTORY
node plugins/literature-scout/skills/readcube-discovery-intake/scripts/shared-access.mjs verify ABSOLUTE_DISCOVERY_SKILL_DIRECTORY
```

The sync validates the committed source manifest and every selected file before
writing; it includes only the four browser files. `source.json` records the source
commit, manifest hash and payload hashes. Runtime use needs neither Git nor access
to the source checkout. Managed-computer and research-specific permissions stay in
`references/internet-access.md` outside the shared payload.

Test the source independently of installed files:

```text
node --test plugins/literature-scout/skills/readcube-discovery-intake/scripts/*.test.mjs
node --test scripts/dimensions-pilot.test.ts plugins/literature-scout/scripts/save-intake-baseline.test.mjs plugins/literature-scout/scripts/install-discovery-skill.test.mjs plugins/literature-scout/scripts/portable-client.test.mjs plugins/literature-scout/scripts/shared-access.test.mjs
uv run plugins/literature-scout/scripts/test-discovery-rank.py
uv run plugins/literature-scout/scripts/test-discovery-feeds.py
```

The last suite preserves the historical feed collector; passing it does not activate feed discovery. PocketBase acceptance additionally requires an explicit pinned binary and coordinator source path, as shown in the reproduction runbook. No test requires production credentials, purchases, or live library writes.
