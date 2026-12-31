# Proposal

## Why

The studio only runs as `archsmith studio <spec>` in a terminal on the laptop that holds the spec: one diagram per process, reachable only at `127.0.0.1`. To open archsmith like an app from the Dock or a phone, without a terminal, it has to run as a service on the homelab k3s cluster, as steward does, with its diagrams kept on the cluster.

## What Changes

- **Workspace mode:** `archsmith studio <directory>` serves every `*.arch.yaml` in that directory. The page gets a diagram picker, **New diagram** and **Delete diagram**. Each diagram keeps its own chat. Ratings and lessons live in one feedback directory for the whole workspace (`<directory>/.archsmith` by default), so every diagram learns from the same lessons.
- **Serving beyond loopback:** `--host <address>` sets the listen address (default `127.0.0.1`), and the repeatable `--allowed-host <name>` adds host names the server accepts besides `localhost` and loopback addresses. `/healthz` answers without the host check, for probes.
- **Installable app:** the page has a web app manifest and icons, so Safari's Add to Dock, Chrome's Install, and Add to Home Screen on a phone give it its own window and icon. This works in local mode as well.
- **Container image:** a Dockerfile builds a non-root image that runs with a read-only root filesystem. A GitHub Actions workflow pushes `ghcr.io/cicdamen/archsmith:main`, plus a version-and-commit tag, on every push to `main`. A CI workflow runs the tests on pull requests.
- **Homelab workload**, which lands in `cicdamen-infra/homelab-k3s`:
  - an Argo CD app and `workloads/archsmith/` (namespace, Deployment, Service, a PVC for the workspace, a NetworkPolicy, and a tailnet-only ingress at `https://archsmith.casperdamen.eu`)
  - a Renovate rule for the image digest
  - a model token Secret and the DNS record, both created by hand.
- **Local mode stays:** `archsmith studio <spec-file>` behaves exactly as now.

Out of scope:
- **Logins and multiple users:** the tailnet is the access boundary, as for steward.
- **Renaming diagrams, subfolders in the workspace, and editing catalog files in the page.**
- **Syncing the workspace with a git repository:** a possible later change.
- **Offline use:** the page needs the server, and draw.io's embed needs internet access.

## Capabilities

### New Capabilities
- `studio-workspace`: serving a directory of specs from one studio. It covers listing, opening, creating and deleting diagrams, a conversation per diagram, and one feedback store for the workspace.
- `studio-hosting`: running the studio as a service. It covers the listen address and allowed host names, the health endpoint, the installable web app manifest, and the container image.

### Modified Capabilities
- `studio`: "Local-only server" also accepts host names given with `--allowed-host` and serves `/healthz` without the host check. It reads and writes only the spec files of its workspace.
- `cli`: "Studio command" also accepts a directory and the `--host` and `--allowed-host` options; "Studio startup errors" covers a missing workspace directory and an `--allowed-host` value that isn't a host name.

## Impact

- **Code:**
  - `src/cli/studio-server.ts`: per-diagram state, spec routes scoped to a diagram, workspace listing and file watching, health route, host options.
  - `src/cli/commands.ts` and `src/cli/main.ts`: directory argument and new options.
  - Studio page: diagram picker, URL that names the diagram, manifest and icons.
  - Chat sessions held per diagram.
- **New files:** `Dockerfile`, `.dockerignore`, `.github/workflows/images.yml` and `ci.yml`, and icon sources.
- **Docs:** `docs/studio.md` (workspace, hosting, installing the app) and the README.
- **Other repo:** the homelab-k3s workload. Its secret and DNS steps are done by hand.
- **Dependencies:** none at runtime. The image installs only production dependencies.
