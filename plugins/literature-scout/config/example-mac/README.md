# Example configuration

These files show one complete configuration for a computer that hosts the optional [workflow-state service](../../pocketbase-pilot/README.md) and runs the discovery skill against it. Seed searches, topic searches and Zotero filing need none of them. Every value is a placeholder: the user directory `/Users/example`, user ID, LAN address, HTTPS origin, and email address. Copy the directory to a private location, replace every value with your own, and pass the copy's absolute path to the commands below. Supply the workflow account credentials through the environment (`SCOUT_POCKETBASE_IDENTITY` and `SCOUT_POCKETBASE_PASSWORD`; initial setup also uses `SCOUT_POCKETBASE_ADMIN_PASSWORD`).

| File | Read by | Contents |
| --- | --- | --- |
| `workflow.json` | `scripts/install-discovery-skill.mjs`, which installs it as the skill's `workflow-settings.json` | Discovery policy, workflow-state storage and sign-in method |
| `deployment.json` | `pocketbase-pilot/scripts/deployment.mjs`, `backup-service.mjs`, `bootstrap-admin.mjs` | PocketBase binary, data and LaunchAgent paths, port and allowed origins |
| `provision.json` | `pocketbase-pilot/scripts/provision-workflow-account.mjs`, `bootstrap-admin.mjs` | Account email and service origins |
| `lan-proxy.json` | `pocketbase-pilot/scripts/install-lan-proxy.mjs` | Optional LAN listener (a private address) forwarding to the loopback service |

`scripts/verify-machine-config.mjs` checks that `workflow.json`, `deployment.json` and `provision.json` agree with each other (port, account configuration and backed-up state directories). From the repository root, after installing the runtime copies:

```text
node plugins/literature-scout/scripts/verify-machine-config.mjs check-runtime ABSOLUTE_CONFIG_DIRECTORY
```

It also compares each file byte for byte with its runtime copy: the installed `workflow-settings.json`, and `deployment.local.json` and `provision.local.json` in the deployment's working directory. `uid` in `deployment.json` and `lan-proxy.json` must be the numeric user ID that runs the service. `tailnet_url` in `provision.json` is the HTTPS origin that other computers use, and it must also appear in `origins` in `deployment.json`. For local use only, set `tailnet_url` to `null`.

Setup, backup and restore are in the [service runbook](../../pocketbase-pilot/REPRODUCING.md).
