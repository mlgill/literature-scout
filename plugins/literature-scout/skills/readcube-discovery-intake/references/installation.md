# Source, installation and private configuration

The maintained source is `plugins/readcube/skills/readcube-discovery-intake` in the agent-plugins checkout. PocketBase schema, hooks and service-management scripts are in `plugins/readcube/pocketbase-pilot`. Commit source, tests and examples; never commit the real settings file, database, papers, receipts or exports.

`workflow-settings.example.json` documents the current policies. Replace every marked identity/path with verified local values and save a private settings file. Missing fields are not defaults. The installed skill reads its adjacent `workflow-settings.json`; checkout commands must set `READCUBE_WORKFLOW_SETTINGS` to the explicit private file. The sample is never selected automatically.

The credential reader is included with this skill. It uses the configured macOS security and 1Password binaries and the existing `readcube-vault-reader` Keychain entry. It forwards the service token only to the 1Password child process. A denied or unavailable Keychain read stops; installation does not create credentials or broaden vault access.

From the checkout root, install with four absolute paths:

```text
node plugins/readcube/scripts/install-discovery-skill.mjs SOURCE_SKILL_DIRECTORY INSTALLED_SKILL_DIRECTORY PRIVATE_SETTINGS_FILE NEW_PREVIOUS_INSTALL_BACKUP
```

The installer verifies source hashes and settings, preserves an existing installation in the named new backup, and refuses unknown installed files. It does not restart the app, install the MCP, start PocketBase, create accounts, or alter the library. Preserve its installation manifest; its `source` identifies the checkout that supplied this installation. Read `plugins/readcube/pocketbase-pilot/REPRODUCING.md` in that checkout before database setup or recovery. The installed skill does not contain the database-management package.

Test the source independently of installed files:

```text
node --test plugins/readcube/skills/readcube-discovery-intake/scripts/*.test.mjs
node --test scripts/dimensions-pilot.test.ts plugins/readcube/scripts/save-intake-baseline.test.mjs plugins/readcube/scripts/install-discovery-skill.test.mjs
uv run plugins/readcube/scripts/test-discovery-rank.py
uv run plugins/readcube/scripts/test-discovery-feeds.py
```

The last suite preserves the historical feed collector; passing it does not activate feed discovery. PocketBase acceptance additionally requires an explicit pinned binary and coordinator source path, as shown in the reproduction runbook. No test requires production credentials, purchases, or live library writes.
