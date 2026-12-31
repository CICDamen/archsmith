# studio-hosting Specification

## Purpose

Lets the studio run as a long-lived service behind a reverse proxy, such as on a home cluster, and be installed as an app from the browser.

## Requirements

### Requirement: Listen address
The studio SHALL listen on the address given with `--host`, and on `127.0.0.1` when none is given. When it listens on an address other than a loopback address, it SHALL still apply its host name check to every request except the health check.

#### Scenario: All interfaces
- **WHEN** the studio runs with `--host 0.0.0.0 --allowed-host archsmith.example.com`
- **THEN** it accepts connections on every interface, and a request with `Host: 10.0.0.5:4321` gets status 403

### Requirement: Allowed host names
The studio SHALL accept requests whose `Host` header names `localhost`, a loopback address, or a name given with `--allowed-host`, with or without a port. The comparison SHALL ignore case.

#### Scenario: Proxied host name
- **WHEN** the studio runs with `--allowed-host archsmith.example.com` and a request arrives with `Host: archsmith.example.com`
- **THEN** the request is served

#### Scenario: Other host name
- **WHEN** the same studio gets a request with `Host: attacker.example`
- **THEN** it responds with status 403

### Requirement: Health check
The studio SHALL answer `GET /healthz` with status 200 and a body that reveals nothing about the workspace, whatever the `Host` header, so container probes can reach it by IP address.

#### Scenario: Probe by pod address
- **WHEN** a probe sends `GET /healthz` with `Host: 10.42.0.17:4321`
- **THEN** the studio responds with status 200

### Requirement: Sign-in
When `ARCHSMITH_USERNAME` and `ARCHSMITH_PASSWORD` are both set, the studio SHALL serve only the health check, a sign-in page and the assets that page and app installation need until the request carries a valid session. A page request without a session SHALL be redirected to the sign-in page, which returns to the requested address after signing in; any other request SHALL get status 401. Setting only one of the two SHALL be refused at startup. Without either, the studio SHALL have no sign-in.

#### Scenario: Open without a session
- **WHEN** a browser without a session opens `/?d=checkout.arch.yaml`
- **THEN** it is redirected to the sign-in page, and after signing in it opens `checkout.arch.yaml`

#### Scenario: Wrong password
- **WHEN** the user signs in with a wrong password
- **THEN** the sign-in page shows that the username and password don't match, keeps the username, and sets no cookie

#### Scenario: Session ends while the page is open
- **WHEN** the session ends while the studio page is open and the page next calls the server
- **THEN** the page opens the sign-in page, which returns to the same diagram afterwards

### Requirement: Sign-in sessions
Signing in with the configured username and password SHALL set an `HttpOnly`, `SameSite=Lax` session cookie that lasts 30 days, marked `Secure` behind an HTTPS proxy, and signed with a key that is kept in the feedback directory and depends on the password. After 10 failed attempts within 15 minutes the studio SHALL refuse further attempts for the rest of that window.

#### Scenario: Too many failures
- **WHEN** 10 sign-in attempts fail within 15 minutes
- **THEN** the next attempt gets status 429, even with the right password

#### Scenario: Password changed
- **WHEN** the studio restarts with a new password
- **THEN** sessions signed before the change are no longer valid

#### Scenario: Sign out
- **WHEN** the user clicks the sign-out button in the top bar
- **THEN** the session cookie is cleared and the sign-in page opens

### Requirement: Installable app
The page SHALL link a web app manifest that names the app archsmith, opens in its own window, starts at the studio's root address, and offers icons of at least 192 and 512 pixels, and SHALL offer an Apple touch icon, so browsers can install it as an app.

#### Scenario: Add to Dock
- **WHEN** the user opens the studio in Safari and chooses File > Add to Dock
- **THEN** the Dock shows an archsmith app with the archsmith icon that opens the studio in its own window

### Requirement: Container image
The project SHALL provide a container image that starts the studio in workspace mode on a mounted directory, runs as a non-root user, works with a read-only root filesystem when `/tmp` is writable, and runs the subscription chat when `CLAUDE_CODE_OAUTH_TOKEN` is set.

#### Scenario: Run the image
- **WHEN** the image runs as user 1000 with a read-only root filesystem, a writable `/tmp`, a directory mounted at `/workspace` and `--allowed-host localhost`
- **THEN** the studio serves the diagrams in `/workspace`, and new diagrams, ratings and lessons are written there

### Requirement: Published images
Every push to the main branch SHALL publish the image to the GitHub container registry under a moving `main` tag and a tag naming the version and commit.

#### Scenario: Push to main
- **WHEN** a commit lands on main
- **THEN** `ghcr.io/cicdamen/archsmith:main` points at an image built from that commit
