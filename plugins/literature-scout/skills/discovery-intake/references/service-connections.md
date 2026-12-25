# Research service connections

## Article Galaxy

Official setup: https://www.researchsolutions.com/article-galaxy-mcp
MCP URL: `https://mcp.articlegalaxy.com/ag/mcp` (OAuth).
Use the configured document-delivery account.

Enable only `check_availability`, `check_reuse_rights`, `get_mcp_usage`, `check_order`, `search_literature`, and `citation_graph`. Keep `place_order` disabled and excluded from the allowlist; enabling it is a separate decision by the user and requires `acquisition.allow_paid_acquisition: true`. Do not silently bill an institutional account for personal reading. A future purchase needs confirmation of the intended billing account as well as price and rights. Current quota and article availability still require live checks; catalog discovery alone does not prove these. Do not create an account, upgrade a subscription, or accept new terms without the user's approval.

Before acquisition or credential selection, read the active private [settings file](installation.md#settings-file). Stop on missing or invalid settings. When `acquisition.allow_paid_acquisition` is false, all orders are disabled; lookup/search and pricing checks never authorize purchase. Before future ordering, verify tool behavior and existing ownership/order history, present the exact DOI/version, price/currency/fees and rights, and obtain confirmation. Standard individual reading rights do not establish AI/TDM permission. Do not automatically purchase separate AI rights.

## Scite

Use MCP first when its available tools provide adequate identifiers, dates, relevance evidence, or citation context for the task. The MCP allowance may be larger than the separate direct API allowance. Reuse adequate results instead of repeating the request through both transports. Use the direct API only for a needed capability or missing information that MCP cannot adequately supply, and note that gap in the run receipt. The allowance sizes and current usage are unspecified; do not invent quotas, remaining balances, or a hard stop. This guidance covers Scite calls, not article purchases or subscription changes.

Credential selection (optional): `scite_recommendations` and `credential_reader` are omitted from `workflow-settings.example.json` by default and are not needed when calling an already connected Scite MCP directly. Both blocks are required by the local helper scripts—`scripts/scite-discovery.mjs` (checked before both `mcp-only` and `api-recommendations` modes) and `scripts/scite-headers.mjs`—which read the referenced 1Password item through `op` and the macOS Keychain. Use the referenced item, whose title must include `scite_recommendations.required_title_capability` (`Recommend`), for recommendation requests, not a second key with different capabilities. Titles describe intended permissions, not verified access. Do not silently substitute another key.

When those optional blocks are configured, `scripts/scite-headers.mjs` can retrieve the key for a Codex Scite MCP configuration without storing secrets in config; never run the helper unredirected in a logging terminal. Enable only read-only tools. The recommendation endpoint is a direct API capability, not a tool in the MCP catalog.

An HTTP 401 or 403 is an authentication or permission failure, not an empty result. Do not loop retries while credentials are unchanged; revalidate access after the user replaces the saved value.

Optional API key reference fields: `scite_recommendations.onepassword_vault_id`, `onepassword_item_id`, `credential_field` (`"credential"`) and `required_title_capability` (`"Recommend"`), alongside `credential_reader` (`op_binary`, `security_binary`, `keychain_service`). Official schema: https://api.scite.ai/openapi.json.

Use the working Scite connector for citation-graph discovery from explicit interest seeds. Incoming citations are candidates; seed papers are context. Validate dates, coverage, relevance and current-library duplicates through the main workflow. Do not sync collections or import new candidates without the applicable user approval.
