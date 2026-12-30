# drawio-export Specification

## Purpose

Defines the `.drawio` file that archsmith produces from a laid-out diagram: valid for draw.io, deterministic, and structured so later tooling can read it back and diff it.

## Requirements

### Requirement: Valid draw.io document
The exporter SHALL produce a single-page draw.io document (`<mxfile>` containing one `<diagram>` with an uncompressed `<mxGraphModel>`) that draw.io opens without errors or repair prompts.

#### Scenario: Opening the output
- **WHEN** a rendered `.drawio` file is opened in the draw.io desktop or web app
- **THEN** it opens without warnings and shows every node, group and flow from the spec

#### Scenario: Uncompressed content
- **WHEN** a rendered file is inspected as text
- **THEN** its `<diagram>` element contains a readable `<mxGraphModel>`, not compressed base64 content

#### Scenario: Diagram title
- **WHEN** the spec sets `title: Checkout AI assistant`
- **THEN** the draw.io page is named `Checkout AI assistant`

### Requirement: Stable element ids
Every node, group and flow cell SHALL get an id derived only from the spec: nodes and groups use their spec id, and flows use their source, target and position among flows with the same source and target.

#### Scenario: Node id
- **WHEN** a spec defines node `docs`
- **THEN** the drawing contains a cell whose id identifies node `docs`

#### Scenario: Unrelated edit keeps ids
- **WHEN** a node is added to a spec and the spec is rendered again
- **THEN** every element that existed before keeps the same cell id

### Requirement: Groups are draw.io containers
Each group SHALL be exported as a draw.io container that is the parent of its members' cells, so that moving the group in draw.io moves its contents.

#### Scenario: Moving a group in draw.io
- **WHEN** a user drags group `storage` in draw.io
- **THEN** the nodes in `storage` move with it

### Requirement: Catalog appearance is applied
Each node and group SHALL be exported with the draw.io style of its catalog entry and with its label from the spec or catalog.

#### Scenario: Vendor icon
- **WHEN** node `api` uses `service: aws-lambda`
- **THEN** its cell carries the catalog style for `aws-lambda` and draw.io shows the Lambda icon

### Requirement: Flow labels and step markers
A flow's `label` SHALL be shown on the flow. A flow's `step` SHALL be shown as a separate, visually distinct numbered marker attached to the flow, so it stays with the flow when it is moved.

#### Scenario: Numbered labelled flow
- **WHEN** a flow has `step: 2` and `label: prompt`
- **THEN** the drawing shows the label `prompt` on the flow and a distinct marker showing `2` attached to the same flow

#### Scenario: Flow without a step
- **WHEN** a flow has no `step`
- **THEN** no step marker is drawn for it

### Requirement: Deterministic output
Rendering the same spec with the same catalog and the same archsmith version SHALL produce byte-identical files.

#### Scenario: Re-render
- **WHEN** a spec is rendered twice
- **THEN** the two output files are byte-identical

### Requirement: Labels are escaped safely
Text from the spec SHALL appear in the drawing exactly as written, including characters that are special in XML or HTML.

#### Scenario: Special characters in a label
- **WHEN** a node label is `R&D <beta> "core"`
- **THEN** draw.io shows exactly `R&D <beta> "core"` and the file remains valid XML
