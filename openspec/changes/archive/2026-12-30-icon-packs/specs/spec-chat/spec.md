## ADDED Requirements

### Requirement: Claude searches every icon
The chat SHALL offer Claude a `find_service` tool that searches every catalog layer, including the vendor icon packs, by words, with optional vendor and kind filters, and returns at most 15 entries. Claude SHALL look a service up before using it, and SHALL prefer a specific vendor icon over a generic shape.

#### Scenario: Service only in a pack
- **WHEN** a user asks to add an ElastiCache cache to an AWS diagram
- **THEN** Claude finds `aws-elasticache` with `find_service` and the spec uses it

### Requirement: Missing services are named
When no catalog entry fits a requested service, Claude SHALL use a generic entry, say in its reply which service is missing, and suggest a catalog entry the user could add, with an `icon` file for a logo.

#### Scenario: Third-party product
- **WHEN** a user asks for a Snowflake warehouse and no catalog defines one
- **THEN** the spec uses a generic database, and the reply names Snowflake as missing and shows a catalog entry with `vendor: snowflake` and an `icon` path
