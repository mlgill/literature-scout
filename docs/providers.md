# From a shelf to a brief

Zotero is the default for new workflows. Choose the library and records explicitly. Keep existing provider choices and permissions. For the optional ReadCube integration, see its [setup guide](readcube.md).

Suppose you want a brief on two papers from a collection. Give the host the **two keys** if you mean those papers, or the **collection key** if you mean every direct member. A search or the highlighted rows in a desktop window cannot substitute for either choice.

## Bind the selection

Use a local provider connection running on the same macOS or Linux machine as the library. Keep captures outside the checkout. Do not paste private records into a remote model.

For Zotero, use Zotero 10+ with local application access enabled. This exposes reads to processes on the same machine through port 23119 on loopback. See the [official local API](https://www.zotero.org/support/dev/web_api/v3/local_api). No login, web key or new storage provider is needed.

Launch the local MCP server through the host's stdio transport. Replace the synthetic values. This illustrates the process arguments, independent of the client's configuration format.

```json
{"command":"node","args":["/opt/tools/zotero-mcp/server.mjs","--local-read","SERVERID"]}
```

To read local PDFs and paper details directly, add `--pdf-root /path/to/Zotero/storage 536870912 --papers` (536870912 is the 512 MiB file size limit). On macOS only, to enable reviewed writes, add `--agent-writes /path/to/journal` with the expanded owner-only absolute journal directory (not a literal `~`); each write requires macOS native approval. Read-only snapshot and brief commands work on macOS or Linux with or without `--agent-writes` and never invoke write tools.

Before capture, bind the request to a provider, connection, library and observation window using the [snapshot recipe](../plugins/literature-scout/skills/research-brief/references/provider-snapshot.md). Call `library_capabilities` with `{}`. Require contract 1, `zotero`, your connection, `users/0` and the requested operation. Then call `library_snapshot` with the synthetic example below.

```json
{"contract":1,"connection":"SERVERID","library":"users/0","selector":{"kind":"records","ids":["PAPR2345","PAPR2346"]}}
```

For the full ordinary collection use `{"kind":"collection","id":"CLST2345"}`. Request at most 50 items. Retain both original tool results under `capabilities` and `snapshot` in a private handoff file. The host must stop on errors, incompatible capabilities, changed identities or incomplete coverage. Never remove the scope to make validation pass.

ReadCube uses its own authorized status and item or list calls. Keep its explicit library ID, exact tool envelopes and capture time. The [same recipe](../plugins/literature-scout/skills/research-brief/references/provider-snapshot.md) describes both handoffs. Each provider needs its own capture.

## Check the result

From the brief skill directory, use private paths in place of these placeholders. Each output path must be new.

```sh
node scripts/brief.mjs snapshot --request request.json --handoff handoff.json --out snapshot.json
node scripts/brief.mjs validate-evidence --request request.json --handoff handoff.json --evidence evidence.json
node scripts/brief.mjs render --request request.json --handoff handoff.json --evidence evidence.json --out new-brief
```

Between the first and second commands, review every screened ID, prepare evidence and bind coverage to the snapshot fingerprint. The fingerprint detects drift between the capture and the brief. For PDFs, follow the [descriptor and page checks](../plugins/literature-scout/skills/research-brief/references/pdf-manifest.md). A snapshot fixes the selection. It does not read or summarize the papers.

## Keep decisions separate

- A public search needs separate consent for the exact query and destinations. Individual public search requests use a 30-second socket timeout. It cannot bound total search duration. Use Ctrl-C during retrieval. Treat any incomplete or unreadable output as an uncertain dispatch, even after a refusal message. Never retry automatically. Public search results establish neither holdings nor first publication.
- A proposed import needs a fresh, complete inventory. A repair receipt covers only changed fields. Check omitted fields against the original source before assuming they were already correct. If status is uncertain, reconcile against the operator's journal before proceeding.
- Preserve existing ReadCube workflows and settings. To switch providers, keep the old history separate and create a new scoped request and snapshot. Never translate local versions, carry over keys by DOI, or import anything automatically. PocketBase can track intake history and preferences. It is not the library provider.
