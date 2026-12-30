## MODIFIED Requirements

### Requirement: Catalog list command
`archsmith catalog list` SHALL print the built-in and user catalog entries with id, kind, vendor, role and name, sorted by id, and SHALL support filtering with `--vendor`, `--role` and `--kind`. With `--all` it SHALL include the vendor icon packs. With `--json` it SHALL print the entries as a JSON array instead.

#### Scenario: Filter by role
- **WHEN** a user runs `archsmith catalog list --role llm-endpoint`
- **THEN** only entries with role `llm-endpoint` are printed, such as `aws-bedrock` and `azure-openai`

#### Scenario: JSON output
- **WHEN** a user runs `archsmith catalog list --json`
- **THEN** standard output is a JSON array where each element has `id`, `kind`, `vendor`, `role` and `name`

#### Scenario: Including the packs
- **WHEN** a user runs `archsmith catalog list --vendor aws --all`
- **THEN** the output includes pack entries such as `aws-elasticache`

## ADDED Requirements

### Requirement: Catalog search command
`archsmith catalog search <words...>` SHALL print the best-matching entries from every layer, best first, with id, kind, vendor, role and name. It SHALL accept `--vendor`, `--kind`, `--limit` (default 20), `--json` and the repeatable `--catalog` option. With no match it SHALL say so and exit with code 1.

#### Scenario: Finding a cache
- **WHEN** a user runs `archsmith catalog search redis cache --vendor azure`
- **THEN** `azure-cache-redis` is printed among the first results

#### Scenario: No match
- **WHEN** a user runs `archsmith catalog search zzzz`
- **THEN** a message says no entries match and the exit code is 1
