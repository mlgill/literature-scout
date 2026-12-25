# Example configuration

These files show one complete configuration for a computer that hosts the PocketBase discovery service and runs the discovery skill. Every value is a placeholder: the host name, user directory `/Users/example`, user ID, LAN address, tailnet URL, e-mail address and 1Password vault and item identifiers. Copy the directory to a private location, replace every value with your own, and pass the copy's absolute path to the commands below. The files hold references to credentials, never credential values.

| File | Read by | Contents |
| --- | --- | --- |
| `workflow.json` | `scripts/install-discovery-skill.mjs`, which installs it as the skill's `workflow-settings.json` | Discovery policy, workflow-state storage and credential references |
| `deployment.json` | `pocketbase-pilot/scripts/deployment.mjs`, `backup-service.mjs`, `bootstrap-admin.mjs` | PocketBase binary, data and LaunchAgent paths, port and allowed origins |
| `provision.json` | `pocketbase-pilot/scripts/provision-workflow-account.mjs`, `bootstrap-admin.mjs` | Administrator and workflow account references |
| `lan-proxy.json` | `pocketbase-pilot/scripts/install-lan-proxy.mjs` | Optional LAN listener (a private address) forwarding to the loopback service |

`scripts/verify-machine-config.mjs` checks that `workflow.json`, `deployment.json` and `provision.json` agree with each other (port, vault, credential reader and backed-up state directories). From the repository root, after installing the runtime copies:

```text
node plugins/literature-scout/scripts/verify-machine-config.mjs check-runtime ABSOLUTE_CONFIG_DIRECTORY
```

It also compares each file byte for byte with its runtime copy: the installed `workflow-settings.json`, and `deployment.local.json` and `provision.local.json` in the deployment's working directory. `uid` in `deployment.json` and `lan-proxy.json` must be the numeric user ID that runs the service.
