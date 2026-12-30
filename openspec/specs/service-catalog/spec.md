# service-catalog Specification

## Purpose

Defines the catalog of concrete cloud services and group types that specs refer to, tagging each with a vendor and a role and giving its draw.io appearance.

## Requirements

### Requirement: Catalog entry contents
Every catalog entry SHALL have a unique kebab-case `id`, a display `name`, a `kind` of `node` or `group`, a kebab-case `vendor`, a kebab-case `role`, and either a draw.io `style` or an `icon`. An entry MAY have `tags`, a list of search words.

#### Scenario: Looking up an entry
- **WHEN** the catalog is asked for `aws-s3`
- **THEN** it returns an entry with kind `node`, vendor `aws`, role `object-storage` and a draw.io style for the S3 icon

#### Scenario: Entry missing a role
- **WHEN** a catalog file contains an entry without a `role`
- **THEN** loading the catalog fails with an error naming the entry id and the missing field

#### Scenario: Third-party vendor
- **WHEN** a catalog file defines an entry with vendor `snowflake`
- **THEN** the catalog loads and lists the entry under vendor `snowflake`

#### Scenario: Neither style nor icon
- **WHEN** a catalog file contains an entry with neither `style` nor `icon`
- **THEN** loading the catalog fails with an error naming the entry id

### Requirement: Built-in seed catalog
archsmith SHALL ship a built-in catalog with node entries for AWS, Azure, GCP and generic services commonly used in cloud deployment, data platform and AI architectures, and group entries for common cloud boundaries and a generic container.

#### Scenario: Seed covers mixed vendors for one role
- **WHEN** the built-in catalog is filtered by role `object-storage`
- **THEN** it contains at least one entry each for `aws`, `azure` and `gcp`

#### Scenario: Seed has a generic group
- **WHEN** the built-in catalog is filtered by kind `group` and vendor `generic`
- **THEN** it contains at least one entry usable as a plain capability block

### Requirement: User catalog files extend and override the built-in catalog
A user SHALL be able to supply one or more catalog files in YAML. Entries with a new id SHALL be added. Entries whose id matches an existing entry SHALL replace it completely. The catalog SHALL be built in layers: the vendor icon packs first, then the built-in catalog, then the user files in the order given, each replacing earlier entries with the same id.

#### Scenario: Adding a service
- **WHEN** a user catalog file defines `litellm` with kind `node` and role `ai-gateway`
- **THEN** specs rendered with that catalog file can use `service: litellm`

#### Scenario: Overriding a built-in style
- **WHEN** a user catalog file defines an entry with id `aws-s3` and a different `style`
- **THEN** nodes using `aws-s3` are rendered with the user's style

#### Scenario: Later file wins
- **WHEN** two user catalog files both define `litellm`
- **THEN** the entry from the file given last is used

#### Scenario: Built-in entry refines a pack icon
- **WHEN** both the AWS pack and the built-in catalog define `aws-sqs`
- **THEN** the catalog returns the built-in entry, with role `messaging`

### Requirement: Default group appearance
A group in a spec that names no `service` SHALL use the built-in generic container appearance.

#### Scenario: Plain capability block
- **WHEN** a spec defines group `storage` with only `label: Storage`
- **THEN** it is drawn with the generic container appearance and the label `Storage`

### Requirement: Vendor icon packs
archsmith SHALL ship icon packs harvested from draw.io's sidebar libraries at a pinned draw.io release, one per vendor, for AWS, Azure, GCP, Kubernetes, Alibaba Cloud, Cloudflare and Salesforce. Every pack entry SHALL be usable as a `service` in a spec.

#### Scenario: Pack entry fields
- **WHEN** the AWS pack is loaded
- **THEN** its ElastiCache entry has id `aws-elasticache` (vendor plus draw.io's icon name), the draw.io sidebar section as its role, draw.io's search words as tags, and a size that fits a 64 by 64 box

#### Scenario: Service missing from the built-in catalog
- **WHEN** a spec uses `service: aws-elasticache`, which only the AWS pack defines
- **THEN** the render succeeds and the node is drawn with draw.io's ElastiCache icon

#### Scenario: Unknown service suggests pack entries
- **WHEN** a spec uses `service: aws-elasticach`
- **THEN** the diagnostic suggests `aws-elasticache`

### Requirement: Icons from image files
A node entry MAY give `icon`, a path to an SVG, PNG or JPEG file relative to the catalog file, or an `https` URL. A file icon SHALL be embedded in the `.drawio` as image data. A URL icon SHALL be referenced by its URL. A `style` given with an icon SHALL add to or override the icon's style. A missing file, another file type or a file over 1 MB SHALL be a catalog error naming the entry.

#### Scenario: Logo next to the catalog file
- **WHEN** `team/catalog.yaml` defines `snowflake` with `icon: logos/snowflake.svg`, and a spec rendered with that catalog uses it
- **THEN** the `.drawio` holds the image from `team/logos/snowflake.svg` as embedded SVG data

#### Scenario: Missing icon file
- **WHEN** an entry's `icon` names a file that does not exist
- **THEN** loading the catalog fails with an error naming the entry id and the path

#### Scenario: Icon on a group
- **WHEN** an entry of kind `group` gives `icon`
- **THEN** loading the catalog fails with an error saying icons are for nodes

### Requirement: Catalog search
The catalog SHALL support searching all layers by words. Each word SHALL match an entry's id, name, role, vendor or tags. Results SHALL be ranked by how many words match and where, then by layer (user files, then built-in, then packs), and SHALL be filterable by vendor and kind.

#### Scenario: Search by common name
- **WHEN** the catalog is searched for `queue` with vendor `aws`
- **THEN** `aws-sqs` is among the first results

#### Scenario: User entries rank first
- **WHEN** a user catalog defines `kafka-cluster` with tags `kafka streaming` and the catalog is searched for `kafka`
- **THEN** `kafka-cluster` ranks above pack entries that also match

### Requirement: Common services are covered
The catalog SHALL contain entries for a fixed list of commonly used services for AWS, Azure and GCP, including message queues, caches, NoSQL and data warehouse services, monitoring and secrets. A build check SHALL fail when one of them is missing.

#### Scenario: Pack update drops a service
- **WHEN** a new pack harvest no longer produces `aws-sqs`
- **THEN** the test suite fails, naming `aws-sqs`
