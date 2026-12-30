# Tasks

## 1. Build setup

- [x] 1.1 Add the dev dependencies `esbuild`, `@codemirror/state`, `@codemirror/view`, `@codemirror/commands`, `@codemirror/lang-yaml` and `@codemirror/lint`, and verify that `bun install` succeeds and `bun run test` still passes
- [x] 1.2 Add `tsconfig.studio.json` (DOM library, `studio/` only) and include it in `bun run typecheck`, and verify that a placeholder `studio/main.ts` type-checks and that a DOM call in a `src/` file fails the existing typecheck
- [x] 1.3 Add `scripts/build-studio.mjs`, which bundles `studio/main.ts` into `dist/studio/studio.js` and copies `index.html` and `studio.css`, and wire it into `bun run build` after `tsc`. Verify that a clean build creates the three files and that `studio.js` contains no `require(` or `node:` references
- [x] 1.4 Extend `test/core-boundary.test.ts` to scan `studio/` with an allowlist of the core, CodeMirror packages and relative imports, and verify by temporarily adding `import "node:fs"` to a studio file and watching the test fail

## 2. Shared CLI file helpers

- [x] 2.1 Move `readText`, `readCatalogs` and `writeAtomic` from `src/cli/commands.ts` into `src/cli/files.ts`, and verify that the existing CLI tests pass unchanged

## 3. Studio server

- [x] 3.1 Implement content versions (SHA-256, or `"missing"`) and `GET /api/state` returning the spec path, text and version plus the catalog texts in startup order, and verify with tests against a server on port 0 for an existing spec, a missing spec and two catalogs
- [x] 3.2 Implement `PUT /api/spec` with the `baseVersion` check, atomic write and 409 response, and verify with tests for a matching save, a stale save that leaves the file untouched, and creating a missing file with `baseVersion: "missing"`
- [x] 3.3 Implement the static routes for `dist/studio/` and 404 for every other path, and verify with tests that `/` serves the page and that `/api/spec/../package.json` and `/etc/passwd` get 404
- [x] 3.4 Implement the `Host` check (403 unless `localhost` or `127.0.0.1` with the server's port), and verify with tests for an allowed host, `attacker.example` and a missing `Host` header, checking that no file is read or written on refusal
- [x] 3.5 Implement directory watching with the 100 ms settle and hash comparison, and `GET /api/events` sending `spec` and `catalog` events, and verify with tests that a rename-over save of the spec sends exactly one `spec` event, that touching the file without changing its content sends none, and that a catalog edit sends a `catalog` event

## 4. Studio command

- [x] 4.1 Implement `runStudio` and the `studio` command with `--catalog`, `--port` and `--no-open`, printing the URL and opening the browser, and verify with a test that runs the built CLI with `--no-open --port 0`, reads the printed URL and fetches `/api/state`
- [x] 4.2 Implement the startup errors (port in use, missing catalog file, missing spec directory) and clean shutdown on SIGINT and SIGTERM, and verify with tests for each error's message and exit code 1, and for exit code 0 after SIGINT
- [x] 4.3 Verify that `archsmith studio --help` lists the options, and add a Studio section to `README.md` whose command runs as written

## 5. Studio page

- [x] 5.1 Implement `controller.ts` (300 ms debounce, render sequence numbers, `dirty`, `diskVersion`, conflict handling, last good XML), and verify with fake-timer unit tests for: one render after continuous typing, a stale render result dropped, diagnostics kept while the last good XML stays, a disk change applied when clean, a disk change raising a conflict when dirty, a 409 save raising a conflict, and "Keep my edits" letting the next save overwrite
- [x] 5.2 Implement `drawio-embed.ts` (wait for `init`, post `load`, queue the latest XML until `init`, ignore other origins), and verify with unit tests using a fake window and iframe
- [x] 5.3 Add `example.ts` with a short starter spec, and verify with a test that it renders without diagnostics
- [x] 5.4 Add a test that `renderSpec` called the way the controller calls it (spec text, catalog texts in startup order, spec path as `sourceName`) gives byte-identical output to `archsmith render --output -` for each file in `examples/`
- [x] 5.5 Build `index.html`, `studio.css`, `api.ts` and `main.ts`: the editor with YAML highlighting and lint markers, the preview iframe, the diagnostics list, the unsaved marker, Save with Ctrl+S or Cmd+S, and the reload-or-keep notice. Verify with `bun run build` and by opening `archsmith studio examples/cloud-deployment.arch.yaml`
- [x] 5.6 Document the studio (starting it, what redraws when, saving and conflicts, the internet requirement, the read-only preview) in `docs/studio.md`, and verify that every command in it runs as written

## 6. Integration

- [x] 6.1 Run `archsmith studio` on each example and check each `studio` spec scenario by hand: preview matches the file, redraw after a pause, `aws-s4` diagnostics with the old diagram kept, save, external edit with a clean and with a dirty editor, conflicting save, catalog edit, a new file, a shape dragged in the preview being replaced, and a request with a foreign `Host` refused. Record the results in the PR description

## Workflow follow-up

- Archive the change with `/openspec-archive-change` once it's implemented and reviewed, so the `studio` capability and the new `cli` requirements land in `openspec/specs/`.
- Next: `llm-frontend`, planned together with a `web-app` change that grows the studio into the main app: a modern, canvas-first page where a chat replaces the YAML editor as the main way to change a drawing, and where a drawing can start from a library drawing (with `shape-library` and `drawio-import`). The YAML editor stays available but out of the way. Then `conventions` and `learn-from-edits`.
