# diagram-layout Specification

## Purpose

Defines how archsmith positions nodes, nested groups and flow routes so that a generated diagram is readable without manual rearranging.

## Requirements

### Requirement: Groups enclose their members
Every node and child group SHALL be placed entirely inside the bounds of its group, with space reserved for the group's label.

#### Scenario: Node inside a capability block
- **WHEN** node `docs` belongs to group `storage`
- **THEN** the bounds of `docs` lie entirely inside the bounds of `storage` and do not overlap the group's label area

#### Scenario: Nested boundaries
- **WHEN** group `subnet-a` is nested in `vpc`, and `vpc` in `region`
- **THEN** `subnet-a` lies entirely inside `vpc`, and `vpc` entirely inside `region`

### Requirement: No overlapping elements
Nodes SHALL NOT overlap other nodes. Sibling groups SHALL NOT overlap each other. A node outside a group SHALL NOT overlap that group.

#### Scenario: Many nodes in one group
- **WHEN** a group contains ten nodes
- **THEN** no two of those nodes' bounds intersect

### Requirement: Flows follow the diagram direction
The layout SHALL arrange elements so that flows predominantly run in the spec's `direction`, wherever the flow graph allows it.

#### Scenario: Left-to-right pipeline
- **WHEN** a spec with `direction: left-to-right` has flows `a -> b -> c` and no other flows
- **THEN** `a` is placed left of `b`, and `b` left of `c`

#### Scenario: Top-to-bottom
- **WHEN** the same spec uses `direction: top-to-bottom`
- **THEN** `a` is placed above `b`, and `b` above `c`

### Requirement: Orthogonal flow routes
Every flow SHALL be routed as horizontal and vertical segments with fixed waypoints computed by the layout, so the drawing keeps its routes when opened.

#### Scenario: Routed flow
- **WHEN** a diagram is laid out
- **THEN** every flow route consists only of horizontal and vertical segments

### Requirement: Deterministic layout
Laying out the same spec with the same catalog SHALL produce identical positions and routes every time.

#### Scenario: Repeated render
- **WHEN** the same spec is rendered twice with the same catalog
- **THEN** every element has the same position and size, and every flow the same waypoints, in both results
