# Research service connections

## Article Galaxy

Official setup: https://www.researchsolutions.com/article-galaxy-mcp
MCP URL: `https://mcp.articlegalaxy.com/ag/mcp` (OAuth).
Saved login: the document-delivery vendor account, 1Password vault `examplevault00000000000001`, item `exampleitem000000000000005`. Store references only, never passwords or tokens in workflow settings. Use the existing secure credential helper or native 1Password browser flow.

The local Codex server name is `article-galaxy`. OAuth login and authenticated tool discovery succeeded on 2026-10-04 using the saved document-delivery vendor account. Only `check_availability`, `check_reuse_rights`, `get_mcp_usage`, `check_order`, `search_literature`, and `citation_graph` are enabled. `place_order` is explicitly disabled and excluded from the allowlist. Do not silently bill an institutional account for personal reading. A future purchase needs confirmation of the intended billing account as well as price and rights. Current quota and article availability still require live checks; catalog discovery alone does not prove these. Do not create an account, upgrade a subscription, or accept new terms without the owner's approval.

Read `../workflow-settings.json` before acquisition. Current policy disables all orders; lookup/search and pricing checks do not authorize purchase. Before future ordering, verify tool behavior and existing ownership/order history, present the exact DOI/version, price/currency/fees and rights, and obtain confirmation. Standard individual reading rights do not establish AI/TDM permission. Do not automatically purchase separate AI rights.

## Scite

Use MCP first when its available tools provide adequate identifiers, dates, relevance evidence, or citation context for the task. The MCP allowance may be larger than the separate direct API allowance. Reuse adequate results instead of repeating the request through both transports. Use the direct API only for a needed capability or missing information that MCP cannot adequately supply, and note that gap in the run receipt. The allowance sizes and current usage are unspecified; do not invent quotas, remaining balances, or a hard stop. This guidance covers Scite calls, not article purchases or subscription changes.

Credential selection: read the explicit `scite_recommendations` reference from workflow-settings.json. The owner designated the item containing Recommend for recommendation requests, not a second key with different capabilities. The current title is `Scite API Key: Papers, Tallies, Search, Citation, Recommend, Journals, Collections, MCP`. Titles describe intended permissions, not verified access. Do not silently substitute another key.

Latest replacement verified on 2026-10-04: search HTTP 200; recommendation HTTP 200 with six results; MCP initialize and tools/list HTTP 200. This supersedes the earlier 401/403 failures below. Local Codex scite MCP now uses scripts/scite-headers.mjs to retrieve the same key from 1Password via the central reference. No secret is stored in config; never run the helper unredirected in a logging terminal. Only the configured read-only tools are enabled. The recommendation endpoint remains a direct API capability, not a tool found in the MCP catalog. Journals and collection endpoint permissions have not been independently exercised.

Verification history on 2026-10-04: the earlier 403 recommendation failure was resolved by the owner's first key replacement; search and recommendations returned HTTP 200, with six recommendation results. After her subsequent replacement/rename, both search and recommendation checks returned HTTP 401 Unauthorized. Access therefore needs revalidation with the corrected saved value; do not retain the old 403 diagnosis or treat the latest failure as an empty result. Do not loop retries while credentials are unchanged. The separate second key was not visible in the accessible automation vault at this check.

API key reference: vault `examplevault00000000000001`, item `exampleitem000000000000004`, field `credential`. Official schema: https://api.scite.ai/openapi.json.

Use the working Scite connector for citation-graph discovery from explicit interest seeds. Incoming citations are candidates; seed papers are context. Validate dates, coverage, relevance and current-library duplicates through the main workflow. Do not sync collections or import new candidates without the applicable user approval.
