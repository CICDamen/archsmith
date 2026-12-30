# Service catalog

The catalog lists every service and group type a diagram spec can use. Each entry says **what a thing is** (its vendor and role) and **what it looks like in draw.io** (its style and size).

The catalog is built in three layers. Each layer replaces entries from the layers below it that have the same id:

1. **Vendor icon packs** (`src/catalog/packs/`): about 2,200 icons taken from draw.io's own sidebar libraries, for AWS, Azure, GCP, Kubernetes, Alibaba Cloud, Cloudflare and Salesforce. Every icon draw.io offers for those vendors can be used in a spec, such as `service: aws-elasticache` or `service: kubernetes-pod`.
2. **The built-in catalog** (`src/catalog/builtin.yaml`): common services and group types, with precise roles. Some of its entries refine a pack icon, for example `aws-sqs` with the role `messaging`.
3. **Your catalog files**, in the order you give them.

To find an entry, search by words. Search covers all three layers and ranks your entries first when matches are equal:

```sh
archsmith catalog search redis cache
archsmith catalog search queue --vendor aws
archsmith catalog search vpc --kind group --json
```

To list entries, use `catalog list`. It shows the built-in catalog and your files; add `--all` to include the packs:

```sh
archsmith catalog list
archsmith catalog list --vendor azure
archsmith catalog list --role llm-endpoint
archsmith catalog list --vendor kubernetes --all
```

### Pack ids

A pack entry's id is the vendor followed by the icon's name in draw.io, in kebab case: `aws-sqs`, `aws-route-53`, `azure-cosmos-db`, `gcp-bigquery`, `kubernetes-deploy`. Its role is the draw.io sidebar section it sits in, such as `application-integration`, and its search words come from draw.io. Pack icons are sized to fit 64 × 64.

## Your own catalog files

Add services and logos, or restyle shipped ones, with your own catalog file:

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

  # A logo from an image file next to this catalog file.
  - id: snowflake
    name: Snowflake
    kind: node
    vendor: snowflake
    role: data-warehouse
    tags: [warehouse, sql]
    icon: logos/snowflake.svg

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
| `vendor` | yes | Kebab-case vendor. archsmith ships `aws`, `azure`, `gcp`, `kubernetes`, `alibaba`, `cloudflare`, `salesforce` and `generic`; use any other, such as `snowflake`, for your own. |
| `role`   | yes | Kebab-case role: what the thing *does*, independent of vendor (see below). |
| `style`  | one of `style` or `icon` | A draw.io style string. With `icon`, it adds to or overrides the icon's style. |
| `icon`   | one of `style` or `icon` | Nodes only. An SVG, PNG or JPEG file, relative to the catalog file, or an `https://` URL. |
| `tags`   | no | Extra search words, such as `[warehouse, sql]`. |
| `width`, `height` | no | Default size for nodes, 64 × 64 if omitted. Ignored for groups, which are sized by the layout. |

### Icons from image files

Use `icon` to draw a node with any logo, such as a third-party product draw.io doesn't ship:

- A **file** is read relative to the catalog file and embedded in the `.drawio` as image data, so the diagram opens anywhere without the file. It must be an `.svg`, `.png`, `.jpg` or `.jpeg` file of at most 1 MB.
- An **`https://` URL** is referenced, not embedded: draw.io loads it when the diagram opens.

Logos are trademarks of their owners; archsmith ships none, so you add the ones you're allowed to use.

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
| `messaging` | SQS, SNS, Service Bus, Pub/Sub |
| `cache` | ElastiCache, Azure Cache for Redis, Memorystore |
| `nosql-database` | DynamoDB, Cosmos DB |
| `data-warehouse` | BigQuery, Snowflake |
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

## Updating the packs

The packs come from a pinned draw.io release, set as `DRAWIO_VERSION` in `scripts/harvest-drawio.mjs`. To move to a newer release, change it and run:

```sh
bun scripts/harvest-drawio.mjs
bun run test
```

The script downloads draw.io's sidebar files from GitHub, rewrites `src/catalog/packs/*.json` and prints how many icons each pack has. The tests fail if a common service went missing or changed its id; in that case, add an entry with the old id to `builtin.yaml`, using the new icon's style.
