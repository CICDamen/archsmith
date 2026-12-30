# Spec Delta

## MODIFIED Requirements

### Requirement: Studio command
`archsmith studio <spec-file>` SHALL start the studio for that spec on `127.0.0.1`, print the studio's URL to standard output, open it in the default browser, and keep running until it is interrupted. It SHALL accept the repeatable `--catalog <file>` option, `--port <number>` (default 4321), `--no-open`, and `--feedback-dir <dir>` (default `.archsmith` in the spec file's directory).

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

### Requirement: Studio startup errors
The studio command SHALL print an error to standard error and exit with code 1 when it cannot start: when the port is in use, when a `--catalog` file does not exist, when the spec file's directory does not exist, or when the `--feedback-dir` path exists and is not a directory.

#### Scenario: Port in use
- **WHEN** a user runs `archsmith studio spec.yaml --port 4321` while another program listens on port 4321
- **THEN** an error naming the port and suggesting `--port` is printed, and the exit code is 1

#### Scenario: Missing catalog file
- **WHEN** a user runs `archsmith studio spec.yaml --catalog missing.yaml`
- **THEN** an error naming `missing.yaml` is printed and the exit code is 1

#### Scenario: Feedback path is a file
- **WHEN** a user runs `archsmith studio spec.yaml --feedback-dir notes.txt` and `notes.txt` is a file
- **THEN** an error naming `notes.txt` is printed and the exit code is 1
