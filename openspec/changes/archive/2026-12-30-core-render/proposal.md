# Proposal

## Why

Drawing cloud deployment, data platform and AI reference architectures in draw.io by hand is slow and repetitive: the same services, groupings and corrections come back in every drawing. archsmith starts with a deterministic core that turns a small, editable text spec into a clean `.drawio` file. Everything planned after it (shape library, import of past drawings, conventions, learning from edits, an LLM front end) builds on this core.

## What Changes

- Introduce a YAML **diagram spec** format: a title, a main flow direction, nested groups (capability blocks such as *Storage* or *AI Gateway*, or boundaries such as a VPC or subnet), nodes that name concrete cloud services, and flows with optional labels and step numbers.
- Introduce a **service catalog**: a built-in seed set of concrete services across AWS, Azure, GCP and generic shapes. Each entry carries a vendor, a role (for example `object-storage` or `llm-endpoint`) and its draw.io appearance. Users can add or override entries with their own catalog file.
- Introduce **automatic layout** that places nodes and nested groups without overlaps, follows the spec's direction and routes flows orthogonally.
- Introduce **draw.io export** that writes deterministic, uncompressed `.drawio` XML with stable element ids derived from the spec ids, so later changes can diff and re-import generated drawings.
- Introduce a command-line interface: `archsmith render` to produce a drawing, and `archsmith catalog list` to look up available services and roles.

Out of scope for this change: the draw.io sidebar shape library, importing existing drawings, convention rules, learning from edits, the LLM free-text front end, and output formats other than draw.io.

## Capabilities

### New Capabilities
- `diagram-spec`: the YAML spec format, its parsing and validation, and how errors are reported.
- `service-catalog`: the catalog of services and group types with vendor, role and draw.io appearance; the built-in seed set; user catalog files that extend or override it.
- `diagram-layout`: placement of nodes, nested groups and flow routes according to the spec's direction, without overlaps.
- `drawio-export`: producing a valid, deterministic `.drawio` document from a laid-out diagram, including group containers and flow step markers.
- `cli`: the `archsmith` command-line commands, their options, outputs and exit codes.

### Modified Capabilities
<!-- none: no existing specs -->

## Impact

- New TypeScript/Node project in this repository (package, build, tests). The repository currently holds only a README and license.
- New runtime dependencies: a YAML parser, a schema validation library, `elkjs` for layout and a CLI argument parser.
- Generated `.drawio` files are opened in the draw.io desktop or web app. Vendor icons rely on the shape sets that ship with draw.io.
