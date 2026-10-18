# Source, installation and configuration

The maintained source is `plugins/readcube/skills/readcube-discovery-intake` in the mlgill/readcube checkout. PocketBase schema, hooks and service-management scripts are in `plugins/readcube/pocketbase-pilot`. The actual non-secret example-mac configuration is committed under `plugins/readcube/config/example-mac`. Keep passwords, tokens, databases, papers, receipts and exports outside Git.

For this Mac, `plugins/readcube/config/example-mac/workflow.json` is the authoritative policy and settings file, including exact paths and 1Password item references. The adjacent `deployment.json` and `provision.json` preserve the service and account-provisioning configuration. `workflow-settings.example.json` is only a template for other installations. Missing fields are not defaults. The installed skill reads its adjacent `workflow-settings.json`; checkout commands must set `READCUBE_WORKFLOW_SETTINGS` to an explicit configuration file. Neither the named Mac configuration nor the sample is selected silently.

A client on another computer can use the existing service-host PocketBase service without installing or hosting PocketBase locally. Supply a separately reviewed settings file with the approved private HTTPS service origin, restricted workflow account references, that computer's credential reader, and its own private run/download/baseline paths. Do not copy the named service-host Mac's loopback origin or absolute paths onto the second Mac. Missing reachability or authentication fails closed; never silently switch to local files. The service-host configuration remains authoritative only for its named host. Native credential approval and the managed computer's existing authenticated browser restriction still apply.

The credential reader is included with this skill. It uses the configured macOS security and 1Password binaries and the existing `readcube-vault-reader` Keychain entry. It forwards the service token only to the 1Password child process. A denied or unavailable Keychain read stops; installation does not create credentials or broaden vault access.

From the checkout root, install with four absolute paths:

```text
node plugins/readcube/scripts/install-discovery-skill.mjs SOURCE_SKILL_DIRECTORY INSTALLED_SKILL_DIRECTORY ABSOLUTE_CHECKOUT/plugins/readcube/config/example-mac/workflow.json NEW_PREVIOUS_INSTALL_BACKUP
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
