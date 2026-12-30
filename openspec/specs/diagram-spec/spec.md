# diagram-spec Specification

## Purpose

Defines the editable YAML text format that describes an architecture diagram (groups, nodes and flows) and how archsmith validates it before rendering.

## Requirements

### Requirement: Spec document structure
A diagram spec SHALL be a YAML document with an optional `title`, an optional `direction`, an optional `groups` map, a required `nodes` map and an optional `flows` list. Group and node ids SHALL be the map keys and SHALL be unique across groups and nodes together.

#### Scenario: Minimal spec
- **WHEN** a spec contains only a `nodes` map with one node naming a known service
- **THEN** the spec is accepted and describes a diagram with that single node

#### Scenario: Id used for both a group and a node
- **WHEN** a spec defines a group `storage` and a node `storage`
- **THEN** validation fails with an error naming the duplicated id `storage`

### Requirement: Diagram direction
The `direction` field SHALL accept `left-to-right`, `right-to-left`, `top-to-bottom` or `bottom-to-top`, and SHALL default to `left-to-right` when omitted.

#### Scenario: Direction omitted
- **WHEN** a spec has no `direction` field
- **THEN** the diagram is treated as `left-to-right`

#### Scenario: Invalid direction
- **WHEN** a spec sets `direction: diagonal`
- **THEN** validation fails with an error at `direction` listing the allowed values

### Requirement: Groups
Each group SHALL have an optional `label`, an optional `parent` naming another group, and an optional `service` naming a group-kind catalog entry that sets its appearance. Groups SHALL form a tree: a group's parent chain MUST NOT contain the group itself.

#### Scenario: Nested groups
- **WHEN** group `subnet-a` has `parent: vpc` and group `vpc` has `parent: region`
- **THEN** the spec is accepted and `subnet-a` is nested inside `vpc`, which is nested inside `region`

#### Scenario: Group cycle
- **WHEN** group `a` has `parent: b` and group `b` has `parent: a`
- **THEN** validation fails with an error naming the cycle between `a` and `b`

#### Scenario: Unknown parent
- **WHEN** a group names a `parent` that is not a defined group
- **THEN** validation fails with an error at that group's `parent` field

### Requirement: Nodes
Each node SHALL have a required `service` naming a node-kind catalog entry, an optional `label`, and an optional `group` naming one defined group. A node SHALL belong to at most one group. When `label` is omitted, the catalog entry's display name SHALL be used.

#### Scenario: Node with default label
- **WHEN** node `docs` has `service: aws-s3` and no `label`
- **THEN** the node's label is the catalog display name for `aws-s3`

#### Scenario: Unknown service
- **WHEN** a node names `service: aws-s4`, which is not in the catalog
- **THEN** validation fails with an error at that node's `service` field that suggests the closest known service ids

#### Scenario: Group-kind service used for a node
- **WHEN** a node names a catalog entry whose kind is `group`, such as `aws-vpc`
- **THEN** validation fails with an error explaining that the entry can only be used on a group

### Requirement: Flows
Each flow SHALL have a required `from` and `to`, each naming a defined node or group, an optional `label` and an optional `step` that is a positive integer.

#### Scenario: Numbered flow
- **WHEN** a flow has `from: api`, `to: llm`, `step: 2` and `label: prompt`
- **THEN** the spec is accepted and the flow carries step 2 and label `prompt`

#### Scenario: Flow to an undefined element
- **WHEN** a flow names `to: cache` and no node or group `cache` exists
- **THEN** validation fails with an error at that flow's `to` field

#### Scenario: Invalid step
- **WHEN** a flow sets `step: 0` or `step: two`
- **THEN** validation fails with an error at that flow's `step` field

### Requirement: Validation reports every error with its location
Validation SHALL report all errors found in a spec at once, not only the first. Each error SHALL include its location as a path into the document (for example `nodes.docs.service`) and a human-readable message.

#### Scenario: Several errors at once
- **WHEN** a spec has an unknown service on one node and an undefined flow target on another
- **THEN** both errors are reported together, each with its own path

#### Scenario: Invalid YAML
- **WHEN** the spec file is not valid YAML
- **THEN** a single error is reported with the line and column of the syntax problem

#### Scenario: Unknown field
- **WHEN** a node contains a field the format does not define, such as `colour`
- **THEN** validation fails with an error at that field naming it as unknown
