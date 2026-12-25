# Existing ReadCube workflows

These instructions apply to the optional ReadCube route. The [offline brief](../README.md#try-a-brief), [Zotero handoff](providers.md) and [attended public search](../plugins/literature-scout/skills/discovery-intake/references/public-discovery.md) work independently of that account.

## Install

Follow the [Scout installation and upgrade guide](install.md). Use a separately authorized ReadCube companion plugin for library access. See the [platform requirements](install.md#operating-systems).

## Before discovery

1. Keep personal files outside the repository. Copy the [settings template](../plugins/literature-scout/skills/discovery-intake/workflow-settings.example.json) to private storage. Set the topic vocabulary, feedback profile, destination and history backend. See the [synthetic Mac example](../plugins/literature-scout/config/example-mac/README.md). Use only one authoritative history.
2. Follow the [connection guide](../plugins/literature-scout/skills/discovery-intake/references/service-connections.md) for an existing authorized account. Settings contain references, never passwords or tokens. Keep credential tools and the Keychain service name explicit. Stop on missing credentials. Do not supply values in issue reports or shared logs.
3. Set `READCUBE_WORKFLOW_SETTINGS` to the absolute private file path in the launching environment. From the discovery skill directory run the following check.

```sh
node scripts/check-settings.mjs "$READCUBE_WORKFLOW_SETTINGS"
```

The template deliberately contains placeholders. A settings check cannot prove account access, permission to call a service or library coverage. Leave purchases disabled. Keep optional sources off unless independently authorized. Some historical collectors rely on undocumented vendor interfaces. Do not activate those routes without vendor clearance. This guide does not enable native AI or recommendations.

## Run one bounded task

For discovery, use a permitted offline batch. Native recommendations are disabled and topic search through this integration is unavailable. See the [MCP contract](../plugins/literature-scout/skills/discovery-intake/references/local-collector.md).

Ask the host to screen an explicit scope without saving. Compare the shortlist to holdings and history. For authorized saves, the [coordinator](../plugins/literature-scout/skills/discovery-intake/scripts/intake-workflow.mjs) prepares a plan. Inspect the target, source evidence, tag and ordinary list before authorizing the companion provider's preview and confirmation. Stop on ambiguous matches. Reconcile an uncertain result before another attempt. Keep download approval separate from screening and purchasing.

Use the [metadata skill](../plugins/literature-scout/skills/metadata-repair/SKILL.md) to compare sources and preserve conflicts. A missing field can stay empty. Keep the [brief](research-brief.md) tied to its actual evidence.

## Storage and updates

File mode keeps event history in new files. The optional [PocketBase service](../plugins/literature-scout/pocketbase-pilot/REPRODUCING.md) tracks feedback, intake and download events. Backups, Kopia, network access and a deployment are separate operational choices. Do not start, reset or migrate a service as part of installing the skills. Check the active skill directory and private settings after updates. Preserve the existing library, history and operator approval boundaries.

## Settings reference

| Field | Check before use |
| --- | --- |
| `topic_vocabulary_path`, `discovery.lookback_months` | Choose the topic definitions and the first-publication window. |
| `composition.collector` | Set explicit queries and page budgets. Keep both `list` and `seed_tag` null when recommendations are disabled. Never set both to active values. |
| `composition.processing`, `composition.metadata` | Choose which evidence sources and processing steps are allowed after approval. |
| `composition.destination` | Preserve the `reading-list` tag and review any ordinary list destination. |
| `credential_reader` | Check the paths to `op` and `security` and the exact Keychain service. Missing values stop credential access. |
| `workflow_state`, `downloads` | Keep the profile, receipts, history and downloads in private locations. |
| `acquisition` | Keep `allow_paid_acquisition` false and `require_purchase_confirmation` true. |

A new profile may start with `{"schema_version":1,"feedback":[],"themes":[]}`. See [coordinated intake](../plugins/literature-scout/skills/discovery-intake/references/coordinated-intake.md) for the history and run files.
