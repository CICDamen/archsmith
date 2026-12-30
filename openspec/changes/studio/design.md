# Design

## Context

`core-render` left a core (`src/spec`, `src/catalog`, `src/model`, `src/layout`, `src/drawio`, `src/index.ts`, `src/diagnostics.ts`) that takes text and returns text, imports no Node APIs, and is guarded by `test/core-boundary.test.ts`. The built-in catalog is embedded as a generated TypeScript string, so the core needs no file access. `renderSpec(specText, { catalogs, sourceName })` returns either the `.drawio` document or every diagnostic. Everything that touches Node (file reads, the atomic write, exit codes) lives in `src/cli/`. The project builds with plain `tsc` and tests with `vitest`.

See proposal.md for why the studio exists, and `specs/studio` and `specs/cli` for the behaviour it must have.

## Goals / Non-Goals

**Goals:**
- The browser runs the same core as the CLI, with no second implementation and no rendering on the server.
- A thin Node server that serves the page, reads and writes one spec file, reads the catalog files, and reports changes on disk.
- Studio logic that can be unit tested in Node without a browser.

**Non-Goals:**
- Keeping the draw.io zoom and scroll position across redraws (see Risks).
- Browser automation tests. The page's DOM code stays thin, and a manual check covers it, as task 8.3 did for `core-render`.
- Hot reload of the studio's own code during development.

## Decisions

### 1. Render in the browser, not on the server
The page imports `renderSpec` from the core and renders on every pause in typing. The server never renders.
This is what decision 2a of `core-render` prepared for, and it keeps the preview byte-identical to the CLI by construction: same function, same inputs (spec text, catalog texts in startup order, and the spec path as `sourceName`). Unsaved edits never need to travel to the server just to be drawn.
*Alternatives:* render on the server and push XML over server-sent events. That needs a round trip per keystroke pause and would leave the core's browser support unused.

### 2. Code layout
```
studio/                 browser code (bundled; DOM types)
  index.html
  main.ts               DOM wiring: editor, iframe, buttons, notices
  controller.ts         pure state machine: text, dirty, versions, conflict, diagnostics, last good XML
  drawio-embed.ts       postMessage protocol with embed.diagrams.net
  api.ts                fetch/EventSource client for the server
  example.ts            starter spec for a missing file
src/cli/
  files.ts              readText, readCatalogs, writeAtomic (moved out of commands.ts, shared)
  studio-server.ts      node:http server: static files, API, file watching, Host check
  commands.ts           runStudio added next to runRender and runCatalogList
```
`controller.ts`, `drawio-embed.ts` and `example.ts` use no DOM globals, so vitest can test them in Node. `main.ts` only connects them to the page.

### 3. Bundle with esbuild into `dist/studio/`
`scripts/build-studio.mjs` bundles `studio/main.ts` (with the core and CodeMirror) into `dist/studio/studio.js` and copies `index.html` and the CSS. `npm run build` runs it after `tsc`. A separate `tsconfig.studio.json` with the DOM library type-checks `studio/`, and `npm run typecheck` includes it.
*Alternatives:* Vite brings a dev server and plugin system the studio doesn't need, because the studio's own server serves the bundle. Plain `tsc` output can't resolve the bare package imports in a browser without an import map.

### 4. CodeMirror 6 as the editor
`@codemirror/state`, `@codemirror/view`, `@codemirror/lang-yaml`, `@codemirror/lint` and `@codemirror/commands`. The lint extension shows diagnostics as line markers and underlines. Diagnostics map to positions from their 1-based line and column.
*Alternatives:* Monaco is several megabytes and harder to bundle. A plain `<textarea>` can't mark lines.

### 5. The server's HTTP surface
Node's `http` module, bound to `127.0.0.1`, port 4321 by default.

| Route | Purpose |
|---|---|
| `GET /`, `/studio.js`, `/studio.css` | the bundled page, from `dist/studio/` next to the built CLI |
| `GET /api/state` | `{ spec: { path, text \| null, version }, catalogs: [{ name, text }] }` |
| `PUT /api/spec` | body `{ text, baseVersion }`; writes with `writeAtomic` when `baseVersion` matches the file's current version, otherwise 409 with the current version |
| `GET /api/events` | server-sent events: `spec` with the new version, `catalog` with the file name |

Anything else is 404. A file's version is the SHA-256 of its content, or `"missing"` when it doesn't exist, so a save of a missing file uses `baseVersion: "missing"`. Content hashes avoid the coarse timestamps of some file systems, and they let the page recognise the change event caused by its own save, because the version matches the one the save returned.
Every request must carry `Host: localhost:<port>` or `127.0.0.1:<port>`, otherwise 403. This blocks DNS rebinding, where a web page points its own host name at 127.0.0.1. Cross-site `PUT` requests with a JSON body need a CORS preflight, and the server answers none, so other sites can't write the spec.

### 6. Watch directories, not files
The server watches the spec's directory and each catalog file's directory with `fs.watch`, filters events by file name, waits 100 ms for a burst to settle, then recomputes the hash and sends an event only if the version changed. Many editors and `git` save by writing a new file and renaming it over the old one, which ends a watch on the old file but shows up as an event in the directory.
*Alternatives:* chokidar handles more edge cases, such as network drives, but adds a dependency for a problem `fs.watch` on a directory already solves on macOS, Linux and Windows.

### 7. draw.io embed protocol
The iframe loads `https://embed.diagrams.net/?embed=1&proto=json&ui=min&spin=1&noSaveBtn=1&noExitBtn=1&saveAndExit=0`. After draw.io posts `{ event: "init" }`, the page posts `{ action: "load", xml, autosave: 0 }`, and posts `load` again for every redraw. Messages from any origin other than `https://embed.diagrams.net` are ignored. draw.io stays in full editing mode rather than `chrome=0`, so users can still select shapes, read their styles and drag groups to check nesting. Nothing listens for draw.io's save or autosave events, so edits there go nowhere.

### 8. The controller owns timing and ordering
The controller debounces edits by 300 ms before rendering. Each render gets a sequence number, and a result older than the latest one shown is dropped, so a slow layout can't overwrite a newer diagram. It tracks `diskVersion` (last version loaded or saved), `dirty` (editor text differs from what was last loaded or saved) and `conflict` (a disk change arrived while dirty, or a save got a 409). Reload-or-keep resolves a conflict. "Keep my edits" adopts the disk's current version as the base, so the next save overwrites. Tests drive it with fake timers and a stub render function.

### 9. Browser code stays inside the core boundary
`test/core-boundary.test.ts` also scans `studio/`: no Node built-ins or Node globals, and only the core, CodeMirror packages and relative imports. This is what keeps the browser running the real core.

### 10. Startup behaviour
`runStudio` checks that the catalog files exist and that the spec's directory exists, then starts listening. On `EADDRINUSE` it prints an error that suggests `--port` and exits with code 1. It doesn't try the next port, so the URL stays predictable. Once listening, it prints the URL to standard output and, unless `--no-open` is given, opens it with `open` (macOS), `xdg-open` (Linux) or `cmd /c start` (Windows). A failed browser launch only prints a note, because the URL is already shown. On SIGINT or SIGTERM it closes the watchers and the server and exits with code 0.

## Risks / Trade-offs

- [Every redraw resets draw.io's zoom and scroll position, because `load` replaces the document] → Accept for now. draw.io fits the page on load, which suits diagrams of the examples' size. If it gets in the way, a later change can try the `merge` action, since cell ids are stable.
- [The studio needs internet access and depends on embed.diagrams.net staying compatible] → The postMessage protocol has been stable for years. A self-hosted draw.io is listed as out of scope and can replace the iframe's URL without other changes.
- [Rendering large specs in the browser could block typing] → The 300 ms debounce keeps redraws rare. If layouts get slow, a later change can move `renderSpec` into a Web Worker, which the core already supports.
- [`fs.watch` can report duplicate or missing events on some file systems] → The settle delay and content hashing absorb duplicates. A missed event is caught by the conflict check on the next save.
- [The bundle includes elkjs, which is about 1.5 MB] → Served locally, so size only affects the first load from disk.

## Migration Plan

Additive. `render` and `catalog list` behave as before, and the helpers moved into `src/cli/files.ts` are covered by the existing CLI tests. Rollback means reverting the change.
