# Design

## Context

The repository is empty apart from a README and license. This change creates the project and the deterministic core of the pipeline agreed during exploration:

```
  free text --[ LLM ]--> spec YAML --[ core: this change ]--> .drawio
              (later)               validate -> model -> layout -> export
```

Requirements are in `specs/`. Later changes (shape library, draw.io import, conventions, learning from edits, LLM front end) depend on two properties of this core: a small format-neutral model in the middle, and `.drawio` output that is deterministic and has stable ids.

## Goals / Non-Goals

**Goals:**
- A pipeline of pure stages (`parse -> validate -> resolve -> layout -> export`) that can each be tested on their own.
- A model with four concepts (nodes, nested groups, flows, direction) and no draw.io details in it.
- A library API that the CLI, and later the LLM front end and importer, sit on top of.
- A core that runs unchanged in Node and in browsers. A local web front end (`studio`, the planned next change) will render specs live with the same code the CLI uses.

**Non-Goals:**
- Your own visual conventions. This change uses draw.io's built-in vendor styles. Conventions come in a later change, and until then a user catalog file can override styles.
- Ports, edge bundling, manual position hints or locked coordinates in the spec.
- Placing one node in more than one group.
- Multi-page drawings.
- Any front end. This change ships the CLI only. `studio` is the next change.

## Decisions

### 1. TypeScript on Node, ESM, plain `tsc` build
The package is a single ESM TypeScript package with a `bin` entry for `archsmith`. It targets Node 20+ and builds with `tsc` (no bundler). Tests run on `vitest`.
*Alternatives:* a bundler such as tsup adds nothing for a CLI and library at this size. Python was ruled out during exploration because of layout options.

### 2. Module layout follows the pipeline
```
src/
  spec/      parse YAML (with source positions) + validate -> DiagramSpec
  catalog/   catalog schema, built-in seed (data), loading + merging user files
  model/     resolve spec + catalog -> Diagram (nodes, groups, flows, direction)
  layout/    Diagram -> LaidOutDiagram via elkjs
  drawio/    LaidOutDiagram -> mxfile XML string
  cli/       commander commands: render, catalog list   (Node only)
  index.ts   public API: loadCatalog, parseSpec, render
```
`model/` is the seam later changes plug into: the importer will produce a `Diagram`, and conventions will transform one.

### 2a. The core is environment-neutral; only `cli/` touches Node
`spec/`, `catalog/`, `model/`, `layout/`, `drawio/` and `index.ts` form the core. They take strings and plain objects, return strings and plain objects, and import no Node built-ins (`fs`, `path`, `process`, `node:*`) and no Node-only packages. Reading files, resolving paths, writing output, exit codes and argument parsing all live in `cli/`. The future `studio` app (a browser editor with live preview in embedded draw.io) can then import the same core without a second implementation.

```
  +---------------- core (no Node APIs) -----------------+
  |  spec  ->  catalog  ->  model  ->  layout  ->  drawio |   text in, text out
  +-------------------------------------------------------+
          ^                                  ^
   +------+------+                    +------+-----------------+
   | cli/ (Node) |                    | studio/ (browser, next)|
   +-------------+                    +------------------------+
```

The boundary is enforced by a test that scans the core's source files and fails on any forbidden import. `elkjs` is used through its bundled build (`elkjs/lib/elk.bundled.js`), which runs in both environments without a web worker setup. Layout is therefore async, and the public `render()` returns a `Promise<string>`.
*Alternatives:* a lint rule (`no-restricted-imports`) works too, but it adds ESLint to the project just for this. A test needs no extra tooling, and ESLint can take over later.

### 3. Validation with `zod` plus a cross-reference pass
`yaml` (eemeli/yaml) parses with a document CST, so each error path (for example `nodes.docs.service`) can be mapped back to a line and column. `zod` strict object schemas check shape and types, and reject unknown fields. A second pass checks references: duplicate ids across groups and nodes, unknown parents, cycles, unknown or wrong-kind services, and undefined flow endpoints. Both passes collect every error instead of stopping at the first. "Did you mean" suggestions use Levenshtein distance over catalog ids (top 3, distance at most 3).
*Alternatives:* JSON Schema with ajv would work and could be published for editors later. zod was chosen for typed output and simpler custom messages. A JSON Schema can be generated from the zod schemas later.

### 4. Catalog as YAML data, validated with the same schema as user files
The built-in seed is edited as `src/catalog/builtin.yaml` but is not read from disk at runtime, because the browser has no file system. A small build script (`scripts/embed-catalog.mjs`, run before `tsc` and before tests) writes it into `src/catalog/builtin.generated.ts` as a string constant, and the core parses that string. The generated file is git-ignored. The seed is validated with the schema used for user catalog files, which tests the format and the seed together. User catalog files reach the core as text: the CLI reads them, and `studio` will get them from the editor. Merging works by id: later sources replace entries completely and never merge fields. Roles are free kebab-case strings, with a documented recommended list (for example `object-storage`, `relational-database`, `vector-search`, `llm-endpoint`, `ai-gateway`, `api-gateway`, `serverless-compute`, `container-orchestration`, `data-ingestion`, `data-processing`, `messaging`, `actor`, `external-system`, `boundary`, `container`).

The seed holds about 30 entries:
- **AWS:** S3, Lambda, EKS, RDS, Bedrock, API Gateway, plus the groups `aws-cloud`, `aws-region`, `aws-vpc` and `aws-subnet`.
- **Azure:** Blob Storage, Functions, AKS, SQL Database, OpenAI, API Management, AI Search, Data Factory, Databricks, plus the groups `azure-subscription`, `azure-resource-group`, `azure-vnet` and `azure-subnet`.
- **GCP:** Cloud Storage, Cloud Run and Vertex AI, plus the group `gcp-project`.
- **Generic:** user, service, database, queue and external system, plus the group `generic-container`.

Styles reference the shape sets that ship with draw.io (`mxgraph.aws4.*` and the `img/lib/azure2/...` and GCP icon paths). Each entry also has a default size: icons are 64x64 with the label below, and boxes are larger.

### 5. Layout with `elkjs`, using the `layered` algorithm and orthogonal routing
The `Diagram` maps to a compound ELK graph: groups become nested ELK nodes, with padding at the top for the label. The settings are `elk.algorithm=layered`, `elk.direction` from the spec, `elk.edgeRouting=ORTHOGONAL` and `elk.hierarchyHandling=INCLUDE_CHILDREN`, so flows that cross groups are laid out globally. Flows that target a group are attached to the group node. Children are given to ELK sorted by spec order, so results are deterministic. ELK's result gives absolute bend points, which are converted to the parent-relative coordinates draw.io expects.
*Alternatives:* Graphviz handles nested clusters and orthogonal routing less well. dagre doesn't support compound graphs well. A custom grid layout would mean writing a layout engine.

### 6. draw.io export: hand-written, deterministic XML
The output is `<mxfile><diagram name=title id=...><mxGraphModel>` with root cells `0` and `1`, then groups in depth-first spec order, then nodes, then flows. Attribute order is fixed. The exporter uses a small XML writer with full attribute escaping, and labels are set with `html=0`, so special characters display literally. No timestamps or random values appear in the output, and `modified`/`etag` attributes are left out.
- **Ids:** `g:<id>` for groups, `n:<id>` for nodes and `f:<from>-><to>#<k>` for flows, where `k` is a flow's index among flows with the same endpoints. Because ids are prefixed, groups and nodes can never collide with the root cells `0` and `1`. Ids are XML-escaped like any other attribute.
- **Groups** are vertices with `container=1`, and their members are children with `parent="g:<id>"` and relative geometry.
- **Flows** are edges with `edgeStyle=orthogonalEdgeStyle`, explicit `<Array as="points">` waypoints from ELK, and `parent` set to the deepest group shared by both endpoints. That's where draw.io expects edge geometry to be relative to.
- **Step markers** are child vertices of the edge cell (`f:...#k:step`) with `relative=1` geometry near the source end, drawn as an ellipse with the step number. Because they are children of the edge, they move with it in draw.io.

*Alternatives:* compressed `<diagram>` content is draw.io's legacy default, but it's opaque and can't be diffed. xmlbuilder2 is a heavier dependency than about 60 lines of writer code, and it doesn't make attribute order easier to guarantee.

### 7. CLI with `commander`
`render` and `catalog list` are thin wrappers over the library API. Errors print as `<file>:<line>:<col> <path>: <message>`. Exit code 0 means success, and 1 means validation, input or other errors. The output is written to a temporary file in the target directory and renamed into place, so a failed render never leaves a partial file or overwrites a good one.

### 8. Testing strategy
- **Unit tests per stage:** spec validation cases mirror the spec scenarios, plus tests for catalog merging and XML escaping.
- **Layout property tests:** containment, no overlaps, orthogonal segments and direction order are checked on the geometry, not on exact coordinates.
- **Golden files:** a few example specs in `examples/` (a cloud deployment, a data platform and an AI reference architecture) are rendered and compared byte-for-byte with committed `.drawio` files. These snapshots also prove determinism. They're updated deliberately with a flag.
- **Manual check:** the golden files are opened in draw.io once per change, recorded as a task, because there's no headless draw.io validator to rely on.

## Risks / Trade-offs

- [The vendor icon style strings or paths in draw.io may be wrong or change between draw.io versions] → Copy each style from draw.io's own sidebar ("Edit Style") when building the seed, check the examples in draw.io, and keep styles as overridable catalog data.
- [ELK layouts of real architectures can look mechanical, for example with long detours around groups] → Accept this for the first change. Layout options stay in one module, so tuning (spacing, node placement strategy, sorting) doesn't affect other stages. Conventions can add layout hints later.
- [elkjs output could differ between elkjs versions, which breaks golden files] → Pin the elkjs version exactly, and treat golden diffs after an upgrade as a deliberate review.
- [Edge geometry relative to the common parent group is easy to get wrong in draw.io] → Cover it with a golden example that has cross-group flows, and with the manual draw.io check.
- [A closed seed catalog won't cover your real services] → User catalog files can add any service from the first release. Generating a draw.io shape library in change 2 makes the catalog easier to maintain.

## Open Questions

- Should the spec format later support a shorthand for flows (such as `api -> llm`) next to the `from`/`to` form? This doesn't affect the model or this change's tasks.
- Should the exact recommended role list be enforced as a closed set once conventions use roles? For now, roles are free strings.
