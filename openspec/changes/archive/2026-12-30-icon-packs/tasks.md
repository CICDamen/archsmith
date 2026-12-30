## 1. Packs

- [x] 1.1 Add `scripts/harvest-drawio.mjs` (pinned draw.io release, sandboxed sidebar run, ids, roles, tags, sizes) and commit the packs it writes to `src/catalog/packs/`
- [x] 1.2 Embed the packs in `packs.generated.ts` from `scripts/embed-catalog.mjs`, parsed on first use

## 2. Catalog

- [x] 2.1 Make `vendor` any kebab-case string, add optional `tags` and `icon`, require `style` or `icon`, and record each entry's `origin`
- [x] 2.2 Build the catalog in layers: packs, built-in, user files
- [x] 2.3 Resolve `icon` through an optional `readIcon` on `CatalogSource`: file icons embedded as data URIs, https URLs referenced, size and type checks, node-only
- [x] 2.4 Add `searchCatalog` with ranking by match and layer, and vendor and kind filters
- [x] 2.5 Add built-in entries that refine common pack icons with precise roles
- [x] 2.6 Tests: layers, open vendor, icon files and errors, search ranking, suggestions from pack ids

## 3. CLI and studio

- [x] 3.1 Supply `readIcon` from `readCatalogs` and the studio's `getCatalogs`, relative to each catalog file
- [x] 3.2 Add `catalog list --all` and `catalog search` with `--vendor`, `--kind`, `--limit`, `--json`
- [x] 3.3 Tests for both commands

## 4. Chat

- [x] 4.1 Add the `find_service` tool and free the `list_catalog` vendor filter
- [x] 4.2 Update the system prompt: search before use, prefer vendor icons, name missing services and suggest an entry
- [x] 4.3 Tests for `find_service`

## 5. Coverage and docs

- [x] 5.1 Add the coverage test and the pack integrity test
- [x] 5.2 Update `docs/catalog.md`: packs and layers, search, icon files, open vendors, new roles, refreshing packs
- [x] 5.3 Render a diagram with pack icons and a file icon and open it in draw.io to check the icons draw
- [x] 5.4 In the studio, ask the chat for an AWS diagram with SQS and ElastiCache and for a Snowflake warehouse, and check it uses the pack icons and names Snowflake as missing
