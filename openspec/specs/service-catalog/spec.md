# service-catalog Specification

## Purpose

Defines the catalog of concrete cloud services and group types that specs refer to, tagging each with a vendor and a role and giving its draw.io appearance.

## Requirements

### Requirement: Catalog entry contents
Every catalog entry SHALL have a unique kebab-case `id`, a display `name`, a `kind` of `node` or `group`, a `vendor` (`aws`, `azure`, `gcp` or `generic`), a kebab-case `role` and a draw.io `style`.

#### Scenario: Looking up an entry
- **WHEN** the catalog is asked for `aws-s3`
- **THEN** it returns an entry with kind `node`, vendor `aws`, role `object-storage` and a draw.io style for the S3 icon

#### Scenario: Entry missing a role
- **WHEN** a catalog file contains an entry without a `role`
- **THEN** loading the catalog fails with an error naming the entry id and the missing field

### Requirement: Built-in seed catalog
archsmith SHALL ship a built-in catalog with node entries for AWS, Azure, GCP and generic services commonly used in cloud deployment, data platform and AI architectures, and group entries for common cloud boundaries and a generic container.

#### Scenario: Seed covers mixed vendors for one role
- **WHEN** the built-in catalog is filtered by role `object-storage`
- **THEN** it contains at least one entry each for `aws`, `azure` and `gcp`

#### Scenario: Seed has a generic group
- **WHEN** the built-in catalog is filtered by kind `group` and vendor `generic`
- **THEN** it contains at least one entry usable as a plain capability block

### Requirement: User catalog files extend and override the built-in catalog
A user SHALL be able to supply one or more catalog files in YAML. Entries with a new id SHALL be added. Entries whose id matches an existing entry SHALL replace it completely. Files SHALL be applied in the order given, after the built-in catalog.

#### Scenario: Adding a service
- **WHEN** a user catalog file defines `litellm` with kind `node` and role `ai-gateway`
- **THEN** specs rendered with that catalog file can use `service: litellm`

#### Scenario: Overriding a built-in style
- **WHEN** a user catalog file defines an entry with id `aws-s3` and a different `style`
- **THEN** nodes using `aws-s3` are rendered with the user's style

#### Scenario: Later file wins
- **WHEN** two user catalog files both define `litellm`
- **THEN** the entry from the file given last is used

### Requirement: Default group appearance
A group in a spec that names no `service` SHALL use the built-in generic container appearance.

#### Scenario: Plain capability block
- **WHEN** a spec defines group `storage` with only `label: Storage`
- **THEN** it is drawn with the generic container appearance and the label `Storage`
