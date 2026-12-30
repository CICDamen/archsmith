# Tasks

## 1. Workspace on the server

- [x] 1.1 Add the workspace model (design §1): single-file and directory modes, diagram listing with title and mtime, name checks and slugging. Verify with `test/workspace.test.ts`: the listing scenario (ignores `notes.md`, dotfiles and subfolders), the `../secrets.arch.yaml` refusal, "Checkout flow" → `checkout-flow.arch.yaml`, and a name with no letters or digits refused.
- [x] 1.2 Move spec state and chat into per-diagram entries created on demand, with one turn lock for the whole server (design §3). Scope the spec and chat routes to `/api/diagrams/:name/…` and add `GET/POST /api/diagrams` and `DELETE /api/diagrams/:name` (design §2). Verify:
  - Update `test/studio-server.test.ts` and `test/studio-chat.test.ts` to the scoped routes, in single-file mode.
  - Add workspace cases: create (and 409 on an existing name); delete removing the file and chat; 405 for create and delete in single-file mode; 404 for unknown and path names; a turn on one diagram making a turn on another answer 409 with the busy diagram's name.
- [x] 1.3 Watch the workspace directory with a debounced rescan that broadcasts `diagrams` and `spec { diagram, version }` (design §4). Verify with server tests: a file written into the workspace shows in `GET /api/diagrams` and sends `diagrams`, and an external edit sends `spec` for that diagram only.
- [x] 1.4 Keep one feedback store for the workspace (design §6): diagram ratings take `diagram`, turn ratings find their turn across sessions, and `specFile` names the diagram's file. Verify with `test/studio-feedback.test.ts` workspace cases: a lesson reaches a turn on another diagram, and a rating keeps its snapshots after its diagram is deleted. Re-run the golden `.drawio` identity test unchanged.

## 2. Host options and the command

- [x] 2.1 Add `--host`, the repeatable `--allowed-host`, `ARCHSMITH_ALLOWED_HOSTS` and `/healthz` before the host check (design §7). Accept a directory argument with the `.archsmith`-in-workspace default, and add the startup error for a bad host name. Verify with `test/studio-cli.test.ts`:
  - workspace start printing the URL
  - `--host 0.0.0.0` printing `listening on 0.0.0.0:<port>` without opening a browser
  - an allowed host served, and another host 403
  - `/healthz` 200 for `Host: 10.42.0.17:4321`
  - the `https://…/` value rejected with exit code 1
  - `--help` listing the new options
- [x] 2.2 Document workspace mode, `--host`, `--allowed-host` and `ARCHSMITH_ALLOWED_HOSTS` in `docs/studio.md` (options table, page, limits) and the README commands. Verify the documented workspace command runs as written against a temporary directory.

## 3. Page

- [x] 3.1 Boot the page from `/?d=<name>`. Without `d`, redirect to the newest diagram or show the empty-workspace view with **Create your first diagram**. Point the API client at the scoped routes and handle the `diagrams` event. Verify with a controller test in `test/workspace-page.test.ts` for picking the start diagram and for name-to-address round trips, and that `bun run build` passes.
- [x] 3.2 Turn the top bar's file name into the diagram menu: list, **New diagram…** with a name field and the "exists" error, **Delete this diagram** with confirmation. Add the unsaved-edits dialog before any navigation away (design §5), and hide create and delete in single-file mode. Verify in the browser against a temporary workspace:
  - switching diagrams
  - creating "Checkout flow"
  - deleting the open diagram, which opens the next one
  - staying on unsaved edits keeps them
  - a file copied in from the shell appears in the menu without a reload
- [x] 3.3 Show "Claude is busy with <diagram>" when a send hits the workspace turn lock, and verify it in the browser with a turn running on another diagram.

## 4. Installable app

- [ ] 4.1 Put the chosen icon (this change's `logo.svg`) in `studio/icons/`, show it beside the name in the top bar, check it at 16 px in a browser tab (thicken strokes and grow the blocks for the favicon if they blur), add `scripts/build-icons.mjs` (with `@resvg/resvg-js` as a dev dependency) and commit the 180, 192, 512 and maskable 512 PNGs. Verify the script reproduces the committed files.
- [ ] 4.2 Add `manifest.webmanifest`, the `index.html` links (manifest, `apple-touch-icon`, `theme-color`, `apple-mobile-web-app-title`), and the server asset entries (design §8). Verify:
  - a server test fetches the manifest and every icon it names
  - in Safari, File > Add to Dock gives an archsmith app with the icon that opens the studio in its own window
  - the installing steps are documented in `docs/studio.md`

## 5. Image and workflows

- [ ] 5.1 Add the multi-stage `Dockerfile` and `.dockerignore` (design §9). Verify by building the image locally and running it with `--read-only --tmpfs /tmp --user 1000:1000`, a mounted temporary workspace, `ARCHSMITH_ALLOWED_HOSTS=localhost` and the subscription token from the token file. Then:
  - `/healthz` answers
  - the page lists the workspace
  - creating a diagram writes the file to the mount
  - one chat turn edits it
- [ ] 5.2 Add `.github/workflows/ci.yml` (install, typecheck, test) and `images.yml` (buildx, `:main` and `:<version>-<sha12>` to GHCR, GitHub Actions cache), with actions pinned by SHA. Verify CI passes on this change's pull request. Describe the images workflow and the one-off "make the package public" step in `docs/studio.md` under hosting.

## 6. Homelab workload (cicdamen-infra/homelab-k3s)

- [ ] 6.1 On a branch in `~/homelab-k3s`, add `apps/archsmith.yaml`, and `workloads/archsmith/` with namespace, PVC, Deployment and Service, NetworkPolicy, ingress with the `tailscale-only` middleware, kustomization with the digest-pinned image, and a README with the Secret and DNS steps (design §11). Add the Renovate rule. Verify that `kubectl kustomize workloads/archsmith` renders, and that the repo's own checks in `tests/` pass.
- [ ] 6.2 After the image is public and the homelab PR is merged, and the user has created the `archsmith-model` Secret and the DNS record, verify on the tailnet:
  - `https://archsmith.casperdamen.eu` loads with a valid certificate
  - a diagram can be created
  - one chat turn on the subscription edits it
  - a rating lands in the workspace's `.archsmith/`
  - a request from outside the tailnet is refused
  - Safari's Add to Dock installs the app

## Workflow follow-up

- The homelab PR in 6.1 needs an approval on `main` there. Merging it is the user's call.
- Archive this change after both PRs are merged, then verify `openspec/specs/studio-workspace` and `studio-hosting` and the updated `studio` and `cli` specs.
