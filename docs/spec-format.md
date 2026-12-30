# Diagram spec format

A diagram spec is a YAML file that describes **what** is in an architecture diagram: groups, nodes and the flows between them. archsmith works out **where** everything goes and what it looks like.

By convention specs are named `<name>.arch.yaml`, so `archsmith render checkout.arch.yaml` writes `checkout.drawio`.

## Example

```yaml spec-example
# The page name in draw.io. Optional.
title: Checkout AI assistant

# Main flow direction: left-to-right (default), right-to-left,
# top-to-bottom or bottom-to-top.
direction: left-to-right

# Groups are containers: capability blocks such as "Storage", or boundaries
# such as an account, region, VPC or subnet. Optional.
groups:
  azure:
    service: azure-subscription      # a group type from the catalog sets its look
    label: Production subscription
  gateway:
    label: AI Gateway                # no service: the generic container look
    parent: azure                    # groups nest via parent
  compute:
    label: Compute
  storage:
    label: Storage

# Nodes name concrete services from the catalog. Required.
nodes:
  shopper:
    service: user
    label: Shopper
  apim:
    service: azure-apim
    group: gateway                   # a node sits in at most one group
  api:
    service: aws-lambda
    label: Checkout API
    group: compute
  llm:
    service: azure-openai            # no label: the catalog name is used
    group: compute
  docs:
    service: aws-s3
    label: Product docs
    group: storage
  vectors:
    service: azure-ai-search
    group: storage

# Flows connect nodes or groups. Optional.
flows:
  - { from: shopper, to: apim, step: 1 }
  - { from: apim, to: api, step: 2 }
  - { from: api, to: llm, step: 3, label: prompt }
  - { from: api, to: vectors, step: 4, label: retrieve }
  - from: docs
    to: vectors
    label: index nightly
```

## Reference

### Top level

| Field | Required | Meaning |
|-------|----------|---------|
| `title` | no | Name of the draw.io page. |
| `direction` | no | `left-to-right` (default), `right-to-left`, `top-to-bottom` or `bottom-to-top`. |
| `groups` | no | Map of group id to group. |
| `nodes` | yes | Map of node id to node. |
| `flows` | no | List of flows. |

**Ids** are the map keys. Group and node ids share one namespace, so the same id can't be both a group and a node. An id starts with a letter and contains only letters, digits, `_`, `.` and `-`.

### Group

| Field | Required | Meaning |
|-------|----------|---------|
| `label` | no | Text shown on the group. |
| `parent` | no | Id of the group this group sits in. Groups form a tree, so cycles aren't allowed. |
| `service` | no | A `group` entry from the catalog, such as `aws-vpc` or `azure-subscription`. Without it, the group uses the generic container look. |

### Node

| Field | Required | Meaning |
|-------|----------|---------|
| `service` | yes | A `node` entry from the catalog, such as `aws-s3` or `azure-openai`. Find one with `archsmith catalog search <words>`. |
| `label` | no | Text shown on the node. Defaults to the catalog entry's name. |
| `group` | no | Id of the group the node sits in. |

### Flow

| Field | Required | Meaning |
|-------|----------|---------|
| `from`, `to` | yes | Ids of nodes or groups. |
| `label` | no | Text shown on the flow. |
| `step` | no | A positive integer, drawn as a numbered marker on the flow (the "(1) (2) (3)" of a reference architecture). |

## Errors

archsmith checks the whole spec before drawing anything, and reports every problem at once with its location:

```text
checkout.arch.yaml:21:14 nodes.api.service: unknown service "aws-lamda"; did you mean "aws-lambda"?
checkout.arch.yaml:40:26 flows[2].to: "cache" is not a defined node or group
```

Unknown fields are errors too, so a typo such as `colour:` or `lable:` never gets silently ignored.
