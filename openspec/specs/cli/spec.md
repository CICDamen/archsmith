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

### Requirement: Help and version
`archsmith --help` and `archsmith <command> --help` SHALL describe commands and options, and `archsmith --version` SHALL print the package version.

#### Scenario: Version
- **WHEN** a user runs `archsmith --version`
- **THEN** the package version is printed and the exit code is 0

### Requirement: Studio command
`archsmith studio <spec-file>` SHALL start the studio for that spec on `127.0.0.1`, print the studio's URL to standard output, open it in the default browser, and keep running until it is interrupted. Given a directory, it SHALL start in workspace mode for it. It SHALL accept the repeatable `--catalog <file>` option, `--port <number>` (default 4321), `--no-open`, and `--feedback-dir <dir>` (default `.archsmith` next to the spec, or in the workspace).

#### Scenario: Start the studio
- **WHEN** a user runs `archsmith studio checkout.arch.yaml`
- **THEN** the command prints `http://127.0.0.1:4321/`, opens that URL in the default browser, and keeps serving the studio

#### Scenario: Without opening a browser
- **WHEN** a user runs `archsmith studio checkout.arch.yaml --no-open --port 5000`
- **THEN** the command prints `http://127.0.0.1:5000/` and opens no browser

#### Scenario: Stop the studio
- **WHEN** the user presses Ctrl+C in the terminal running the studio
- **THEN** the server stops and the command exits with code 0

#### Scenario: Feedback directory
- **WHEN** a user runs `archsmith studio checkout.arch.yaml --feedback-dir ../arch-feedback`
- **THEN** the studio stores ratings and reads lessons in `../arch-feedback`, creating it on the first rating

#### Scenario: Workspace
- **WHEN** a user runs `archsmith studio diagrams/`
- **THEN** the command prints `http://127.0.0.1:4321/` and the page lists the diagrams in `diagrams/`

### Requirement: Studio startup errors
The studio command SHALL print an error to standard error and exit with code 1 when it cannot start: when the port is in use, when a `--catalog` file does not exist, when the spec file's directory does not exist, when the `--feedback-dir` path exists and is not a directory, or when an `--allowed-host` value is not a host name.

#### Scenario: Port in use
- **WHEN** a user runs `archsmith studio spec.yaml --port 4321` while another program listens on port 4321
- **THEN** an error naming the port and suggesting `--port` is printed, and the exit code is 1

#### Scenario: Missing catalog file
- **WHEN** a user runs `archsmith studio spec.yaml --catalog missing.yaml`
- **THEN** an error naming `missing.yaml` is printed and the exit code is 1

#### Scenario: Feedback path is a file
- **WHEN** a user runs `archsmith studio spec.yaml --feedback-dir notes.txt` and `notes.txt` is a file
- **THEN** an error naming `notes.txt` is printed and the exit code is 1

#### Scenario: Bad allowed host
- **WHEN** a user runs `archsmith studio diagrams/ --allowed-host "https://archsmith.example.com/"`
- **THEN** an error saying to give a host name such as `archsmith.example.com` is printed and the exit code is 1

### Requirement: Catalog search command
`archsmith catalog search <words...>` SHALL print the best-matching entries from every layer, best first, with id, kind, vendor, role and name. It SHALL accept `--vendor`, `--kind`, `--limit` (default 20), `--json` and the repeatable `--catalog` option. With no match it SHALL say so and exit with code 1.

#### Scenario: Finding a cache
- **WHEN** a user runs `archsmith catalog search redis cache --vendor azure`
- **THEN** `azure-cache-redis` is printed among the first results

#### Scenario: No match
- **WHEN** a user runs `archsmith catalog search zzzz`
- **THEN** a message says no entries match and the exit code is 1

### Requirement: Studio serving options
The studio command SHALL accept `--host <address>` to choose the listen address (default `127.0.0.1`) and the repeatable `--allowed-host <name>` to accept requests for that host name. When the listen address is not a loopback address, it SHALL print the address it listens on instead of a URL.

#### Scenario: Serve for a proxy
- **WHEN** a user runs `archsmith studio /workspace --host 0.0.0.0 --allowed-host archsmith.example.com --no-open`
- **THEN** the command prints that it listens on `0.0.0.0:4321`, opens no browser, and serves requests for `archsmith.example.com`
