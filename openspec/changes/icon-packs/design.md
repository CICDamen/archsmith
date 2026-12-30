# Design

## Context

- `src/catalog/catalog.ts` parses catalog YAML into `CatalogEntry` values. `loadCatalog(sources)` starts from `builtinCatalog()` (parsed once from `builtin.yaml`, embedded as a string by `scripts/embed-catalog.mjs`) and merges each user file over it. The core never reads files: the CLI reads catalog files and passes `{ text, name }`.
- `VENDORS` fixes the vendor to `aws | azure | gcp | generic`; the chat's `list_catalog` tool repeats that enum.
- `parseSpec` checks every `service` against the catalog and suggests near ids with edit distance.
- The studio re-reads catalog files on every render through `getCatalogs()`, and the chat tools use the same function.
- draw.io's sidebar libraries (`src/main/webapp/js/diagramly/sidebar/Sidebar-*.js`) are plain scripts that call `createVertexTemplateEntry(style, width, height, value, title, …, tags)` for each shape.

## Goals / Non-Goals

**Goals:**
- Every icon draw.io ships for the major clouds can be used in a spec without hand work.
- Any logo can be added from an image file, and the `.drawio` stays self-contained.
- Claude finds the right icon by searching, not by guessing from a short list.
- Losing a common service in a pack update is caught by the test suite.

**Non-Goals:**
- Downloading or updating packs at run time.
- IBM Cloud, network gear, and draw.io's general shape sets.
- A shared library of frequently used entries (planned separately; it can hold project catalogs and logos).

## Decisions

### 1. Harvest by running draw.io's sidebar files in a sandbox

`scripts/harvest-drawio.mjs` downloads the sidebar files for a pinned draw.io release (`DRAWIO_VERSION`, now `v33.0.9`) and runs each in a `node:vm` context. A stand-in `Sidebar` records every `createVertexTemplateEntry` call with the current sidebar section (`setCurrentSearchEntryLibrary`), and stubs everything else.

Alternatives considered:
- Parsing the files with regular expressions: the styles are built from local variables and string concatenation, so regexes miss most of them.
- draw.io's own icon index or the vendors' icon zips: the vendors' zips carry no draw.io styles and their licenses differ per vendor; draw.io's styles are what draw.io users already have.

The script is a maintainer step. Its output, `src/catalog/packs/<vendor>.json`, is committed, so builds are reproducible and pack changes show in review.

### 2. Pack entries

- **Ids**: vendor plus the icon's own name in draw.io (`resIcon=mxgraph.aws4.sqs` gives `aws-sqs`; `img/lib/azure2/…/Cache_Redis.svg` gives `azure-cache-redis`), else the title. A repeated vendor word is dropped (`azure-azure-cosmos-db` becomes `azure-cosmos-db`), and a numbered variant takes the plain id when no shape has it (`cloudwatch_2` becomes `aws-cloudwatch`). The first shape with an id wins, so labelled or outlined variants later in the sidebar are skipped.
- **Role**: the sidebar section in kebab case (`application-integration`). These are coarse, which is why the built-in catalog refines the common ones (decision 4).
- **Size**: scaled to fit 64 × 64, keeping the aspect ratio, so icons from different vendors line up.
- **Labels**: archsmith lays labels out below icons. Libraries whose styles put the label inside (Alibaba Cloud, Cloudflare cards) get `verticalLabelPosition=bottom;verticalAlign=top;align=center;` appended, which draw.io lets win.
- **Skipped**: arrows, illustrations, text, legends and the GCP category tiles.
- **GCP** combines `GCP3` (the 2025 icons, core products) and `GCPIcons` (wider coverage). `GCP3` wins where both have the same id.

About 2,200 entries in 1.2 MB of JSON. The embed script wraps each pack as a string in `packs.generated.ts`; they are parsed on first use, not at import.

### 3. Layers and origin

`loadCatalog` builds `packs → built-in → user files`, each replacing earlier entries by id. `CatalogEntry` gains `origin: "pack" | "builtin" | "user"` and `tags: string[]`. Pack JSON is generated and trusted: it skips the YAML parser but goes through the same entry schema in a test.

`catalog.list()` keeps its signature. A new `listOwn()` (or a filter `origin`) gives built-in and user entries, which is what `catalog list` and `list_catalog` show by default, because 2,200 rows help nobody.

### 4. Refining pack icons in `builtin.yaml`

The built-in catalog gains entries for common services whose pack role is too coarse: `aws-sqs`, `aws-sns`, `aws-elasticache`, `aws-dynamodb`, `azure-service-bus`, `azure-cache-redis`, `azure-cosmos-db`, `gcp-pub-sub`, `gcp-memorystore` and `gcp-bigquery`. Each repeats the pack's style and sets a precise role (`messaging`, `cache`, `nosql-database`, `data-warehouse`). New roles are added to the role table in `docs/catalog.md`.

### 5. Open vendor and tags

`vendor` becomes any kebab-case string. `VENDORS` stays as the list of vendors archsmith ships, for help text and docs only. `tags` is an optional list of strings in catalog files.

### 6. Icon files without file access in the core

`CatalogSource` gains an optional `readIcon(path): { data: Uint8Array } | { error: string }`. The CLI's `readCatalogs` supplies one that resolves the path against the catalog file's folder, and so does the studio server for the chat tools. The studio page renders in the browser, so `GET /api/state` sends each catalog file's icons as base64 by path, and the page builds its `readIcon` from them. A changed logo shows the next time a catalog file changes or the page reloads. Without `readIcon`, a file icon is a catalog error ("icon files need a catalog read from disk"); `https` URLs need no reader.

The entry's style becomes `image;html=1;aspect=fixed;imageAspect=0;verticalLabelPosition=bottom;verticalAlign=top;align=center;image=<ref>;` followed by the entry's own `style`, if any (draw.io lets later properties win). File icons use draw.io's own data-URI form, `data:image/svg+xml,<base64>` (no `;base64`, since `;` separates style properties). The type comes from the extension and is checked against the file's first bytes. Files over 1 MB are refused, to keep diagrams small.

### 7. Search

`searchCatalog(catalog, words, { vendor?, kind?, limit })` lives in `src/catalog/search.ts`. Words are lowercased; each scores per entry: exact id or id segment 6, name word 4, tag 2, role or vendor 1, substring of id or name 1. Entries matching no word are dropped. Ties break on layer (user, built-in, pack), then id. Plain scoring is enough for a few thousand entries and is easy to test.

`archsmith catalog search` and the chat's `find_service` both call it. `find_service` returns at most 15 rows: `id, kind, vendor, role, name, from` (user catalog, built-in or icon pack).

Chat replies are plain text in the studio, so the page shows fenced code blocks (such as a suggested catalog entry) as code.

### 8. Chat prompt

The system prompt says: look services up with `find_service` (every icon, including the vendor packs) or `list_catalog` (built-in and user entries); prefer a specific vendor icon over a generic shape; if nothing fits, use a generic entry, name the missing service in the reply, and show a catalog entry the user could add, with `vendor` and an `icon` path for a logo. `list_catalog`'s vendor filter becomes a free string.

### 9. Coverage test

`test/catalog-coverage.test.ts` holds a list of about 15 ids per cloud (queues, caches, NoSQL, warehouses, monitoring, secrets, identity, CDN, DNS, containers, functions) and checks the loaded catalog has each. Every pack entry is also checked against the entry schema, for unique ids, and that each style names an icon.

## Risks / Trade-offs

- [draw.io renames an icon in a later release, changing its id] → The release is pinned; the coverage test and golden tests catch changes when someone bumps it, and the built-in layer can keep an old id with the new style.
- [Package size grows by ~1.2 MB, and the studio page bundle by the same] → Acceptable for a local tool; packs parse lazily.
- [Pack roles are coarse] → The built-in layer refines common services, and search uses names and tags rather than roles.
- [Third-party logos have their own trademark terms] → archsmith ships none; users add their own files.
- [The sandbox stubs miss a library's helper] → That library harvests fewer entries; the script prints counts per pack, and IBM Cloud is left out for this reason.
