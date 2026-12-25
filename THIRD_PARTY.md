# Third-party notices

The [project license](LICENSE) covers Literature Scout's own code and documentation. It does not cover third-party works, papers or the material listed under the distribution hold below.

The plugin includes [plugin notices](plugins/literature-scout/THIRD_PARTY.md), and both the plugin and standalone skill include [local notices](plugins/literature-scout/skills/discovery-intake/THIRD_PARTY.md) alongside the discovery skill.

## Distribution hold

The mascot on the current main branch and historical artwork require provenance review. Do not redistribute the repository, plugin or standalone skill until the applicable material is cleared.

## Separately installed tools and services

- The [npm lockfile](package-lock.json) covers development tools. Playwright and playwright-core carry Apache-2.0 plus upstream notices. Prettier carries MIT. Retain their own licenses and notices if bundling them. Browser binaries have separate terms.
- The optional [PocketBase runtime pin](plugins/literature-scout/pocketbase-pilot/runtime-lock.json) identifies a separate [MIT-licensed distribution](https://github.com/pocketbase/pocketbase/blob/v0.40.4/LICENSE.md). PocketBase, Kopia and credential tools are external installations.
- Access to a metadata service, private library or publication does not establish permission to share records, PDFs, figures, annotations or derived reports. Check source terms and any required attribution before sharing.

[Zotero](https://www.zotero.org/support/terms/trademark) is a registered trademark of the Corporation for Digital Scholarship. The project is independent of the products and services it supports.
