# Tasks

## 1. Project setup

- [ ] 1.1 Create the TypeScript ESM package (`package.json` with `bin: archsmith`, `tsconfig.json`, `src/index.ts`, `.gitignore`), and verify that `npm run build` emits `dist/` without errors
- [ ] 1.2 Add dependencies (`yaml`, `zod`, `elkjs` pinned exactly, `commander`) and dev dependencies (`typescript`, `vitest`, `@types/node`), and verify that `npm install` succeeds and `npm test` runs a placeholder test
- [ ] 1.3 Add the core boundary test, which fails when any file under `src/spec`, `src/catalog`, `src/model`, `src/layout`, `src/drawio` or `src/index.ts` imports a Node built-in (`fs`, `path`, `process`, `node:*`, and others), and verify it by temporarily adding an `import 'node:fs'` to a core file and watching the test fail

## 2. Service catalog

- [ ] 2.1 Define the catalog entry schema (id, name, kind, vendor, role, style, default size) and the loader that reports every error with entry id and field, and verify with unit tests for valid entries, a missing role, a bad vendor and duplicate ids within one file
- [ ] 2.2 Implement merging of built-in and user catalogs (by id, full replacement, later file wins) plus filtering by vendor, role and kind, and verify with unit tests for each `service-catalog` scenario
- [ ] 2.3 Add `scripts/embed-catalog.mjs`, which writes `src/catalog/builtin.yaml` into a git-ignored `src/catalog/builtin.generated.ts` string constant and is wired into the `build` and `test` scripts, and verify that a clean `npm run build` creates it and that the core loads the built-in catalog without reading files
- [ ] 2.4 Write `src/catalog/builtin.yaml` with the seed entries from design.md, copying each style from draw.io's sidebar, and verify that a test loads it without errors, finds AWS, Azure and GCP entries for `object-storage`, and finds `generic-container`
- [ ] 2.5 Document the catalog file format and the recommended role list in `docs/catalog.md`, and verify that the example user catalog in the doc loads in a test

## 3. Diagram spec

- [ ] 3.1 Implement YAML parsing with source positions, and verify that an invalid YAML test reports one error with line and column
- [ ] 3.2 Implement the zod schemas for title, direction (default `left-to-right`), groups, nodes and flows with strict unknown-field rejection, and verify with unit tests for the structure, direction and unknown-field scenarios
- [ ] 3.3 Implement the cross-reference pass (duplicate ids, unknown or cyclic parents, unknown or wrong-kind services with "did you mean" suggestions, undefined flow endpoints, invalid steps) that collects all errors, and verify with one unit test per `diagram-spec` scenario, including the several-errors-at-once case
- [ ] 3.4 Document the spec format with an annotated example in `docs/spec-format.md`, and verify that the documented example passes validation in a test

## 4. Model

- [ ] 4.1 Implement resolution of a validated spec and catalog into the `Diagram` model (nodes with resolved label, style and size, a group tree with resolved appearance, flows, direction), and verify with unit tests for default labels, default group appearance and nested groups

## 5. Layout

- [ ] 5.1 Implement the `Diagram` to ELK compound graph mapping (label padding for groups, direction, orthogonal routing, hierarchy handling, spec-order sorting), and verify with a unit test inspecting the generated ELK graph for a nested example
- [ ] 5.2 Map the ELK result back to parent-relative geometry and waypoints in a `LaidOutDiagram`, and verify with property tests for containment, no overlaps, orthogonal segments, and direction order for `left-to-right` and `top-to-bottom` chains
- [ ] 5.3 Verify determinism with a test that lays out the same diagram twice and asserts identical geometry

## 6. draw.io export

- [ ] 6.1 Implement the small XML writer with fixed attribute order and full escaping, and verify with unit tests for `&`, `<`, `>`, quotes and newlines in labels
- [ ] 6.2 Export groups as containers and nodes as child vertices with catalog styles and stable `g:`/`n:` ids, and verify with tests that parse the output XML and check the parent links, ids and styles
- [ ] 6.3 Export flows as orthogonal edges with waypoints, the correct common-parent cell, a label, stable `f:` ids, and step markers as edge children, and verify with tests for a cross-group flow, a labelled numbered flow and a flow without a step
- [ ] 6.4 Wrap the output in an uncompressed `mxfile` single-page document named after the title, and verify with a test that the `<diagram>` holds a readable `<mxGraphModel>` and that two renders are byte-identical
- [ ] 6.5 Expose the async `render(specText, { catalogs: string[] })` library API from `src/index.ts` (catalogs passed as text, no file access), and verify with a test that renders a spec string end to end

## 7. CLI

- [ ] 7.1 Implement `archsmith render` with default and explicit output paths, `--output -`, repeatable `--catalog` and atomic writes, and verify with tests that run the built CLI against temporary directories for each `cli` render scenario
- [ ] 7.2 Implement error reporting (`file:line:col path: message` to stderr, exit code 1, no file written) and verify with tests for an invalid spec, a missing file and an existing output that is left untouched on failure
- [ ] 7.3 Implement `archsmith catalog list` with `--vendor`, `--role`, `--kind` and `--json`, and verify with tests for role filtering and the JSON shape
- [ ] 7.4 Verify that `archsmith --help`, `archsmith render --help` and `archsmith --version` print the expected output, and update `README.md` with installation and quick start

## 8. Examples and integration

- [ ] 8.1 Add example specs to `examples/`: a cloud deployment with nested AWS or Azure boundaries, a data platform with left-to-right stages, and an AI reference architecture with capability blocks, mixed vendors and numbered flows. Verify that each renders with exit code 0
- [ ] 8.2 Commit the rendered `.drawio` files as golden files with a golden test (and an update flag), and verify that `npm test` passes and that changing a spec makes the golden test fail
- [ ] 8.3 Open each golden `.drawio` file in draw.io and confirm that it opens without warnings, shows the vendor icons, nests groups correctly, moves group contents with the group, and keeps step markers on their flows. Record the result in the change's PR description

## Workflow follow-up

- Archive the change with `/openspec-archive-change` once it's implemented and reviewed, so the five capabilities land in `openspec/specs/`.
- Then start change 2 (`studio`): a local web front end that renders specs live in embedded draw.io for quick inspection and iteration, built on the environment-neutral core from this change. The rest of the roadmap: `shape-library`, `drawio-import`, `conventions`, `learn-from-edits`, `llm-frontend`.
