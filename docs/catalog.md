# Service catalog

The catalog lists every service and group type a diagram spec can use. Each entry says **what a thing is** (its vendor and role) and **what it looks like in draw.io** (its style and size).

archsmith ships a built-in catalog (`src/catalog/builtin.yaml`) with common AWS, Azure, GCP and generic entries. To see it, run:

```sh
archsmith catalog list
archsmith catalog list --vendor azure
archsmith catalog list --role llm-endpoint
archsmith catalog list --kind group --json
```

## Your own catalog files

Add services, or restyle built-in ones, with your own catalog file:

```sh
archsmith render diagram.arch.yaml --catalog my-catalog.yaml
archsmith render diagram.arch.yaml --catalog team.yaml --catalog mine.yaml
```

Catalog files apply in the order given, after the built-in catalog:

- An entry with a **new id** is added.
- An entry with an **existing id** replaces that entry **completely**. Fields aren't merged, so give every field.
- When two of your files define the same id, the **later file wins**.

## File format

A catalog file is YAML with one key, `entries`, holding a list of entries:

```yaml catalog-example
entries:
  - id: litellm
    name: LiteLLM
    kind: node
    vendor: generic
    role: ai-gateway
    width: 120
    height: 60
    style: "rounded=1;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;"

  # Restyle a built-in entry: same id, all fields given.
  - id: aws-s3
    name: Amazon S3
    kind: node
    vendor: aws
    role: object-storage
    style: "sketch=0;outlineConnect=0;fontColor=#232F3E;fillColor=#7AA116;strokeColor=#ffffff;verticalLabelPosition=bottom;verticalAlign=top;align=center;html=1;aspect=fixed;shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.s3;"

  - id: landing-zone
    name: Landing zone
    kind: group
    vendor: generic
    role: cloud-account
    style: "rounded=0;whiteSpace=wrap;html=1;container=1;collapsible=0;fillColor=none;strokeColor=#82b366;dashed=1;verticalAlign=top;align=left;spacingLeft=10;"
```

| Field    | Required | Meaning |
|----------|----------|---------|
| `id`     | yes | Unique kebab-case id, used as `service:` in specs. |
| `name`   | yes | Display name, used as the label when a spec gives none. |
| `kind`   | yes | `node` for things you draw, `group` for containers (boundaries and capability blocks). |
| `vendor` | yes | `aws`, `azure`, `gcp` or `generic`. |
| `role`   | yes | Kebab-case role: what the thing *does*, independent of vendor (see below). |
| `style`  | yes | A draw.io style string. |
| `width`, `height` | no | Default size for nodes, 64 × 64 if omitted. Ignored for groups, which are sized by the layout. |

### Getting a style from draw.io

1. Drag the shape you want from draw.io's sidebar onto a page, and style it the way you like.
2. Select it, open **Edit Style** (Ctrl/Cmd+E) and copy the text.
3. Paste it as the entry's `style`. For groups, make sure it includes `container=1;`.

archsmith always shows labels as plain text, so `html=1` in a style is fine to keep.

## Roles

Roles let archsmith treat services from different vendors as the same kind of thing. For example, conventions and lessons learned about `object-storage` apply to S3, Blob Storage and Cloud Storage alike. A role can be any kebab-case word, but stick to this list where one fits:

| Role | For example |
|------|-------------|
| `object-storage` | S3, Blob Storage, Cloud Storage |
| `relational-database` | RDS, Azure SQL Database |
| `vector-search` | Azure AI Search |
| `llm-endpoint` | Bedrock, Azure OpenAI, Vertex AI |
| `ai-gateway` | LiteLLM, an AI gateway in front of models |
| `api-gateway` | API Gateway, API Management |
| `serverless-compute` | Lambda, Functions, Cloud Run |
| `container-orchestration` | EKS, AKS |
| `data-ingestion` | Data Factory |
| `data-processing` | Databricks |
| `messaging` | queues and event streams |
| `service` | a generic application service |
| `actor` | users and people |
| `external-system` | systems outside your scope |
| `cloud-account` | AWS Cloud, Azure subscription, GCP project (groups) |
| `region` | a cloud region (group) |
| `resource-group` | an Azure resource group (group) |
| `virtual-network` | VPC, VNet (group) |
| `subnet` | a subnet (group) |
| `container` | a plain capability block such as *Storage* or *AI Gateway* (group) |

A spec group that names no `service` uses the built-in `generic-container` appearance.
