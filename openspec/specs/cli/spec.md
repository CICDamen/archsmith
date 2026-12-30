# cli Specification

## Purpose

Defines the `archsmith` command-line interface for rendering diagram specs to draw.io and for browsing the service catalog.

## Requirements

### Requirement: Render command
`archsmith render <spec-file>` SHALL validate the spec and write a `.drawio` file. Without `--output`, the file SHALL be written next to the spec with the spec's name and extension `.drawio`, where a trailing `.arch` or `.yaml`/`.yml` is replaced. With `--output <path>`, it SHALL be written to that path.

#### Scenario: Default output path
- **WHEN** a user runs `archsmith render diagrams/checkout.arch.yaml`
- **THEN** `diagrams/checkout.drawio` is written and the command exits with code 0

#### Scenario: Explicit output path
- **WHEN** a user runs `archsmith render checkout.yaml --output out/checkout.drawio`
- **THEN** `out/checkout.drawio` is written, creating `out/` if needed

#### Scenario: Write to standard output
- **WHEN** a user runs `archsmith render checkout.yaml --output -`
- **THEN** the draw.io document is written to standard output and no file is created

### Requirement: Invalid specs are not rendered
When a spec or catalog file fails validation, the CLI SHALL print every error with its location to standard error, exit with a non-zero code, and write no output file.

#### Scenario: Spec with errors
- **WHEN** a user renders a spec that has an unknown service
- **THEN** the error with its path is printed to standard error, the exit code is 1, and no `.drawio` file is created or overwritten

#### Scenario: Missing spec file
- **WHEN** the given spec file does not exist
- **THEN** an error naming the path is printed and the exit code is 1

### Requirement: User catalog option
The `render` and `catalog list` commands SHALL accept a repeatable `--catalog <file>` option that adds user catalog files in the order given.

#### Scenario: Rendering with a user catalog
- **WHEN** a user runs `archsmith render spec.yaml --catalog mine.yaml` and the spec uses a service defined only in `mine.yaml`
- **THEN** the render succeeds using that entry

### Requirement: Catalog list command
`archsmith catalog list` SHALL print the available catalog entries with id, kind, vendor, role and name, sorted by id, and SHALL support filtering with `--vendor`, `--role` and `--kind`. With `--json` it SHALL print the entries as a JSON array instead.

#### Scenario: Filter by role
- **WHEN** a user runs `archsmith catalog list --role llm-endpoint`
- **THEN** only entries with role `llm-endpoint` are printed, such as `aws-bedrock` and `azure-openai`

#### Scenario: JSON output
- **WHEN** a user runs `archsmith catalog list --json`
- **THEN** standard output is a JSON array where each element has `id`, `kind`, `vendor`, `role` and `name`

### Requirement: Help and version
`archsmith --help` and `archsmith <command> --help` SHALL describe commands and options, and `archsmith --version` SHALL print the package version.

#### Scenario: Version
- **WHEN** a user runs `archsmith --version`
- **THEN** the package version is printed and the exit code is 0
