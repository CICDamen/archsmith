# Spec Delta

## ADDED Requirements

### Requirement: Studio serving options
The studio command SHALL accept `--host <address>` to choose the listen address (default `127.0.0.1`) and the repeatable `--allowed-host <name>` to accept requests for that host name. When the listen address is not a loopback address, it SHALL print the address it listens on instead of a URL.

#### Scenario: Serve for a proxy
- **WHEN** a user runs `archsmith studio /workspace --host 0.0.0.0 --allowed-host archsmith.example.com --no-open`
- **THEN** the command prints that it listens on `0.0.0.0:4321`, opens no browser, and serves requests for `archsmith.example.com`

## MODIFIED Requirements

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
