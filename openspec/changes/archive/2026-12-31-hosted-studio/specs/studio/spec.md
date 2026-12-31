# Spec Delta

## MODIFIED Requirements

### Requirement: Local-only server
The studio server SHALL listen on the loopback interface unless `--host` names another address. It SHALL refuse requests whose `Host` header names anything other than `localhost`, a loopback address or a name given with `--allowed-host`, except `GET /healthz`. It SHALL read and write only the spec file, or the diagram files of its workspace, and the feedback directory, and read only the catalog files given at startup.

#### Scenario: Request from another host name
- **WHEN** a request reaches the studio server with `Host: attacker.example:4321`
- **THEN** the server responds with status 403 and reads or writes no file

#### Scenario: Request for another file
- **WHEN** a request asks the server to read or write a path other than the spec file
- **THEN** the server responds with status 404 and no other file is read or written

#### Scenario: Health check from any host name
- **WHEN** a request for `GET /healthz` arrives with `Host: 10.42.0.17:4321`
- **THEN** the server responds with status 200 and reads or writes no file
