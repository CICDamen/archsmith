# Design

## Context

- **One spec per server.** `startStudioServer` (`src/cli/studio-server.ts`) is built around a single resolved `specPath`:
  - `known` versions for the spec and catalog files, with a watcher per directory
  - one `ChatSession`, one `FeedbackStore`
  - unscoped routes (`/api/state`, `/api/spec`, `/api/chat`, …), and `/api/events` sending `spec` and `catalog` events
- **Loopback only.** It listens on `127.0.0.1` only, and `allowedHost` accepts only `localhost:<port>` and `127.0.0.1:<port>`.
- **The page assumes one spec.** It boots from `GET /api/state` (`studio/main.tsx`) into a `StudioController`, a `ChatController` and a `FeedbackController` for that one spec. The page is served from `/`, `/studio.js` and `/studio.css`. It has no manifest and no icons.
- **No CI.** The repo has no GitHub workflows and no Dockerfile.
- **Steward as the template.** It runs on the homelab this way (`cicdamen-infra/homelab-k3s`, `workloads/steward/`):
  - a non-root pod under gVisor with a read-only root filesystem, a `/tmp` emptyDir, and a `local-path-retain` PVC
  - default-deny NetworkPolicy, plus only what the pod needs
  - a Traefik ingress limited to the tailnet by the `tailscale-only` middleware, with a Let's Encrypt certificate
  - its image tag pinned by digest in `kustomization.yaml` and bumped by Renovate (`docker:pinDigests`)
  - `CLAUDE_CODE_OAUTH_TOKEN` in a Secret made by hand
  - an image built with `node:<ver>-trixie-slim`, `HOME=/tmp`, `USER 1000:1000`, for amd64 only
- **Subscription chat.** It goes through the Agent SDK and its bundled Claude Code binary, an optional dependency. It writes only to `HOME` and a temp working directory.

## Goals / Non-Goals

**Goals:**
- One server code path for both modes, so local single-file use and the hosted workspace can't drift apart.
- Keep the page's controllers as they are; the diagram is chosen when the page loads.
- An image that runs under the homelab's restricted pod security with no writable root filesystem.

**Non-Goals:**
- Running several turns at once, or several studio replicas. The workspace is a single-writer volume.
- Live collaboration between two open tabs on the same diagram, beyond what the "changes on disk" notice already gives.

## Decisions

### 1. Single-file mode is a one-diagram workspace
`startStudioServer` takes either `{ specPath }` or `{ workspaceDir }`. Inside, a `Workspace` gives the diagram list, resolves names to paths, and says whether create and delete are allowed.
- **Single-file:** the workspace holds exactly the given file, whether or not it exists yet. Its name is the file's base name, and create and delete are refused (405).
- **Directory:** the workspace lists `*.arch.yaml` files directly in the directory.

Every spec route works on a named diagram in both modes. *Alternative:* a separate workspace server next to the current one. That would duplicate save, conflict, watcher and chat handling, which is where the bugs live.

### 2. Routes are scoped to a diagram
| Route | Purpose |
|---|---|
| `GET /api/diagrams` | `{ mode, diagrams: [{ name, title, mtime }] }`, newest first |
| `POST /api/diagrams` | `{ name }` → creates the file from the example spec; returns the entry. 409 if it exists, 400 if the name has no letters or digits |
| `DELETE /api/diagrams/:name` | deletes the file and its chat; 405 in single-file mode |
| `GET /api/diagrams/:name/state` | what `/api/state` returns today, for that diagram |
| `PUT /api/diagrams/:name/spec` | save with base version, as today |
| `GET/POST/DELETE /api/diagrams/:name/chat`, `POST …/chat/stop` | that diagram's conversation |
| `PUT /api/chat/model` | the model choice, shared by the whole studio, as the spec-chat requirement says it stays until the studio stops |

- **Feedback and lessons routes stay unscoped:** the store is per workspace. A diagram rating's body gains `diagram`. A turn rating finds its turn by `turnId` across every diagram's session.
- **Name checks:** `:name` must match `^[A-Za-z0-9][A-Za-z0-9._-]*\.arch\.yaml$` and be a current diagram of the workspace, else 404. That covers `..`, separators and leading dots before any path is built.
- **New names:** a new diagram's name is slugged (lowercase, runs of other characters become `-`, trimmed) before `.arch.yaml` is added. Files made outside the studio with capitals still open.
- **Events:** `/api/events` sends `spec { diagram, version }`, `diagrams` (the list changed) and `catalog`.

### 3. Per-diagram state, created lazily
The server keeps a `Map<name, { version, chat }>`. An entry is made the first time a diagram is opened or chatted on, and dropped on delete or when the file disappears.
- **One turn at a time:** a running-turn lock is held by the server, not per session. A second turn on any diagram gets 409, with the name of the busy diagram (spec: Conversation per diagram).
- **No limit on sessions:** they live in memory, as today. One person's workspace won't hold enough for that to matter.

### 4. Watching a workspace
One `fs.watch` on the workspace directory, plus the catalog directories as today. Any event in the workspace directory schedules a debounced rescan (settle time, as now):
- a listing that differs from the last one broadcasts `diagrams`
- a diagram whose content version changed broadcasts `spec { diagram, version }`

A full rescan reads every diagram file. That is cheap for tens of small YAML files, and avoids relying on `filename` from `fs.watch`, which is unreliable on some filesystems.

### 5. Switching diagrams reloads the page
The address is `/?d=<name>`. Picking another diagram, creating one or deleting the open one navigates to the new address. Before navigating, the page asks about unsaved edits with its own dialog, because the `beforeunload` prompt can't offer a choice.
- **Without `d`:** the page reads `GET /api/diagrams` and replaces the address with the newest diagram, or shows the empty-workspace view.
- **Why a reload:** each load builds fresh controllers for one diagram, so `StudioController`, the chat and the draw.io embed need no "switch" logic. *Alternative:* swapping controllers in place. That would mean resetting undo history, embed state and pending renders, which is more code and more ways to leak one diagram's state into another, to save about a second per switch.

The top bar's file name becomes a menu: the diagram list, **New diagram…**, and **Delete this diagram**. The last two are hidden in single-file mode.

### 6. Feedback in a workspace
In workspace mode the `FeedbackStore` lives at `<workspace>/.archsmith`, or at `--feedback-dir`.
- **`specFile`:** a record names the diagram's file name, relative to the workspace. In single-file mode it stays the spec path as given.
- **Lessons:** every session's `getLessons` reads the one store.
- **Deleting a diagram** leaves its ratings. Their snapshots still open from the feedback list (spec: Delete a diagram).

### 7. Host and listen options
- **`--host <address>`:** passed to `server.listen` (default `127.0.0.1`).
- **`--allowed-host <name>`:** repeatable. Each value must be a bare host name, letters, digits, dots and hyphens; anything else is a startup error. Host headers are compared case-insensitively with the port stripped, against `localhost`, `127.0.0.1`, `[::1]` and the allowed names.
- **`/healthz`:** checked before the host check, returning `ok`, so kubelet probes by pod IP work.
- **Non-loopback listen:** the command prints `listening on <host>:<port>` and does not open a browser.

*Alternative:* turning the host check off with a flag when proxied. The check is what stops DNS rebinding against a studio that writes files and spends model credits, so it stays and is configured instead.

### 8. Installable app
The page gets a `manifest.webmanifest`:
- `name` and `short_name` "archsmith", `display: standalone`, `start_url: "/"`, `scope: "/"`
- theme and background colours from the page palette
- PNG icons at 192 and 512, plus a maskable 512

`index.html` links it, along with `apple-touch-icon` (180 px), `apple-mobile-web-app-title` and `theme-color`. The icon is the chosen "spec braces" mark: two components joined by an amber flow between dark braces, on a light tile (`logo.svg` in this change is the reference). It is kept as one SVG in `studio/icons/` and also shown next to the name in the top bar. `scripts/build-icons.mjs` renders the PNGs with `@resvg/resvg-js`, a dev dependency, and the PNGs are committed, so neither the build nor the image needs the renderer. The server's asset table serves them.

No service worker: the studio can't do anything offline, and current Safari and Chrome install a page with only the manifest.

### 9. Container image
A multi-stage `Dockerfile`:
- **Build stage:** `oven/bun`, pinned by digest. Runs `bun install --frozen-lockfile` and `bun run build`.
- **Dependencies stage:** `bun install --production --frozen-lockfile`, keeping optional dependencies, because the Agent SDK's Claude Code binary is one. bun installs the musl build of that binary next to the glibc one; the stage removes the musl build, which the glibc runtime never loads (about 330 MB).
- **Runtime stage:** `node:22-trixie-slim`, pinned by digest. Copies `package.json`, `dist/` and the production `node_modules`, owned by 1000:1000, and sets `ENV HOME=/tmp NODE_ENV=production` and `USER 1000:1000`.
  - Entry point: `node dist/cli/main.js studio /workspace --host 0.0.0.0 --no-open`.
  - The host name comes from `ARCHSMITH_ALLOWED_HOSTS`, read by the command as a comma-separated addition to `--allowed-host`, so the manifest sets it with an env var instead of overriding the command.

amd64 only, like steward.

### 10. Workflows
- **`ci.yml`:** on pull requests and pushes to main, `bun install --frozen-lockfile`, `bun run typecheck` and `bun run test`.
- **`images.yml`:** on push to main and manual dispatch. Builds with buildx and pushes `ghcr.io/cicdamen/archsmith:main` and `:<version>-<sha12>`, with the GitHub Actions cache.
- **Pinning:** actions are pinned by commit SHA, as in steward.

The GHCR package has to be made public once by hand after the first push, or the cluster can't pull it without a pull secret.

### 11. Homelab workload (in `cicdamen-infra/homelab-k3s`)
- **Argo CD app:** `apps/archsmith.yaml`, pointing at `workloads/archsmith/`.
- **`namespace.yaml`:** `pod-security.kubernetes.io/enforce: restricted`.
- **`pvc.yaml`:** `archsmith-workspace`, 1Gi, `local-path-retain`.
- **`archsmith.yaml`:**
  - Deployment with `replicas: 1`, `Recreate`, `runtimeClassName: gvisor`, no service account token, non-root, read-only root filesystem
  - `/tmp` emptyDir and `/workspace` from the PVC
  - `ARCHSMITH_ALLOWED_HOSTS=archsmith.casperdamen.eu`, and `envFrom` the `archsmith-model` Secret
  - probes on `/healthz`
  - memory limit around 1.5Gi, since the Claude Code binary runs per turn
  - a Service on 4321
- **`networkpolicy.yaml`:**
  - default deny, plus DNS
  - ingress only from Traefik (`10.42.0.1/32`, as steward) on 4321
  - egress to public addresses on 443, excluding private, tailnet and link-local ranges, as steward's gateway
- **`ingress.yaml`:** `archsmith.casperdamen.eu` on `websecure` with the `letsencrypt` resolver and a `tailscale-only` middleware in the namespace.
- **`kustomization.yaml`:** pins `ghcr.io/cicdamen/archsmith:main@sha256:…`.
- **Renovate:** a rule in `renovate.json` for digest-only PRs without the release-age wait, like steward's.
- **`README.md`:** documents the Secret and the DNS A record (`archsmith.casperdamen.eu` → `100.80.102.19` at TransIP), both done by hand.

The netpol-gate init container steward uses is left out. Unlike steward, archsmith's pod holds no tool credentials, only the model token. *Alternative:* routing model traffic through a proxy like steward's gateway. That isn't needed when the chat tools can only touch spec text.

## Risks / Trade-offs

- [A workspace holds one person's diagrams with no login] → It is reachable only over the tailnet (the ingress middleware plus Traefik bound to the Tailscale IP), as steward. The host check and the JSON-only POST rule stay.
- [No backup of the PVC] → The README says so, as for steward. Specs are small text files, easy to copy out with `kubectl cp`. Git sync is a possible follow-up.
- [Deleting a diagram is final] → The page asks for confirmation, and the ratings keep the spec snapshots.
- [Page reload on every switch costs about a second, mostly the draw.io embed] → Accepted for simpler, safer state (decision 5).
- [The Agent SDK under gVisor] → Steward already runs it there. The task list includes a first live chat turn on the cluster.
- [Two tabs on one diagram can still race] → The base-version save check and the disk-change notice handle it, as in local mode.

## Migration Plan

1. Merge the archsmith change. The images workflow publishes `ghcr.io/cicdamen/archsmith:main`. Make the package public.
2. In homelab-k3s, open a PR with the workload and its README, then merge it. Argo syncs it, and the pod waits on the Secret.
3. By hand: create the `archsmith-model` Secret and the DNS A record.
4. Open `https://archsmith.casperdamen.eu` on the tailnet, create a diagram, chat once, and choose Add to Dock.

Rollback: delete the Argo app, or revert its PR. The PVC is retained. Local mode is unaffected throughout.
