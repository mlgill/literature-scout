# Changelog

Newest first.

## Unreleased

- The LAN proxy installer tests, which need macOS, moved to `install-lan-proxy.macos.test.mjs` and still skip on other systems. CI runs on Ubuntu only. The README has an operating-systems section that says which parts require macOS ([#17](https://github.com/mlgill/literature-scout/issues/17)).
- Discovery runs from a plugin install with no clone or `npm ci`: the collector moved into the discovery skill with a copy of its cookie library. `credential_reader.keychain_service` takes any name you choose. The full settings validator accepts the `files` backend, and `check-settings.mjs` checks a settings file without installing anything ([#11](https://github.com/mlgill/literature-scout/issues/11)).

## 0.1.0

- First standalone version. The skills, the PocketBase service and their history were split out of a larger private repository that also held the ReadCube MCP server and one computer's configuration. The server is now the separate `readcube` plugin in [readcube-mcp](https://github.com/mlgill/readcube-mcp), which these skills require.
