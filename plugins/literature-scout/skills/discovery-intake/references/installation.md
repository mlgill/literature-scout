# Source, installation and configuration

The maintained source is `plugins/literature-scout/skills/discovery-intake` in this repository. Seed searches, topic searches and Zotero filing do not need the optional [PocketBase workflow-state service](../../../pocketbase-pilot/README.md) (Zotero filing uses the local Zotero MCP server instead). That service stores shared state for coordinated intake only. See [example configuration](../../../config/example-mac/README.md) for a complete set of service settings.

## Settings file

For a plugin install, put your settings in `~/.config/literature-scout/workflow-settings.json`. A standalone installation uses `workflow-settings.json` beside `SKILL.md` first. The environment variable `READCUBE_WORKFLOW_SETTINGS` overrides both paths and must name an absolute file. An invalid override stops the command.

For Zotero use the [filing settings](zotero-filing.md#before-your-first-save). For the full coordinator start from `workflow-settings.example.json` and replace the placeholders.

A computer that does not host the service can still use it. Give it its own settings file with the service's HTTPS origin, the workflow account references, that computer's credential reader, and its own run, download and baseline paths. Do not reuse the host's loopback origin or absolute paths. If the service is unreachable or sign-in fails, the command stops; it does not switch to local files.

Use a directory named `discovery-intake` for a standalone installation, and avoid loading the same skill from both a plugin and a standalone copy.

## Minimal remote client

A client of the optional service needs Node.js 22.18 or later, a checkout of this repository, the 1Password CLI with the macOS Keychain, and network access to the service.

To upgrade an existing client, pass its current settings file to the installer below unchanged. For a new computer, start from `workflow-settings.example.json` and set every field; its loopback URL and its placeholder paths and IDs must all be replaced. Keep the settings and state outside Git.

After installation, run the remote-client check:

```text
node INSTALLED_SKILL_DIRECTORY/scripts/remote-client.mjs ABSOLUTE_INSTALLED_SKILL_DIRECTORY SERVICE_HTTPS_ORIGIN
```

Give the service origin with no trailing slash. The check compares it with the installed settings, rejects loopback URLs and file storage, checks the installed files and settings against the manifest, validates the topic vocabulary, and confirms that the credential executables exist. It runs offline: it reads no credentials and contacts nothing.

To test the connection itself, run `node scripts/workflow-state.mjs snapshot NEW_PRIVATE_JSON` from the installed skill directory. It signs in with the workflow account and writes the current state to a new private file.

The credential reader is part of this skill. It uses the `security` and `op` binaries named in `credential_reader` and the Keychain entry named by `credential_reader.keychain_service`, and passes the service-account token only to the `op` process. If the Keychain read is denied, the command stops.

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

To check a full coordinator settings file without installing anything, run `node scripts/check-settings.mjs ABSOLUTE_SETTINGS_FILE` from this skill's directory. It applies the same check as the installer and the remote-client check (schema, placeholders, storage backend, topic vocabulary, and that the credential executables exist), prints one JSON line on success or one line per kind of problem naming each setting, and reads no credential and contacts nothing.

The installer verifies source hashes and settings, preserves an existing installation in the named new backup, and refuses unknown installed files. It does not restart the app, install the MCP, start PocketBase, create accounts, or alter the library. Preserve its installation manifest; its `source` identifies the checkout that supplied this installation. The installed skill does not include the optional service's scripts. For service setup, backup or recovery, use `plugins/literature-scout/pocketbase-pilot/REPRODUCING.md` in that checkout.

## Test the source

```text
node --test plugins/literature-scout/skills/discovery-intake/scripts/*.test.mjs
node --test plugins/literature-scout/scripts/save-intake-baseline.test.mjs plugins/literature-scout/scripts/install-discovery-skill.test.mjs plugins/literature-scout/scripts/portable-client.test.mjs
uv run plugins/literature-scout/scripts/test-discovery-rank.py
uv run plugins/literature-scout/scripts/test-discovery-feeds.py
```

The last suite preserves the historical feed collector; passing it does not activate feed discovery. For the full verification gate (including the optional service and browser tests), see [Tests and acceptance](../../../pocketbase-pilot/REPRODUCING.md#tests-and-acceptance). No test requires production credentials, purchases, or live library writes.
