# Proposal

## Why

With only the CLI, working on a diagram means a slow loop: edit the YAML, run `archsmith render`, open the `.drawio` file in draw.io, then go back to the YAML. Checking whether a grouping, a direction or a flow label reads well takes several round trips. A local studio that shows the drawing next to the spec, and redraws it as you type, cuts that loop down to seconds. It is also the first user of the environment-neutral core from `core-render`, which was built so that a browser can run the same rendering code as the CLI.

## What Changes

- Add an `archsmith studio <spec-file>` command that starts a local web server, opens the studio in the default browser, and keeps running until it is stopped.
- The studio page shows a **spec editor** next to a **live preview** in draw.io's embedded editor. The preview redraws shortly after each edit, using the same core as `archsmith render`, so the preview and a CLI render of the same spec are identical.
- When the spec has errors, the studio lists every diagnostic with its line and column, marks those lines in the editor, and keeps showing the last diagram that rendered.
- The editor saves back to the spec file on disk. When the file changes on disk (for example, from another editor or `git checkout`), the studio reloads it, or warns first when the editor holds unsaved edits.
- User catalog files passed with `--catalog` apply in the studio as in `render`, and the studio picks up changes to them.
- The preview is for looking only: edits made inside draw.io are not saved and are replaced at the next redraw.

Out of scope for this change: saving or importing edits made in draw.io, a self-hosted copy of draw.io for offline use, editing several specs at once, hosting the studio for other people, and an LLM front end.

## Capabilities

### New Capabilities
- `studio`: the local web studio, covering its spec editor, live preview, diagnostics display, syncing with the spec and catalog files on disk, and the security limits of its local server.

### Modified Capabilities
- `cli`: a new `studio` command, with its options, startup output and exit behaviour.

## Impact

- New `studio` command in `src/cli/`, and a small local HTTP server built on Node's `http` module, with no web framework.
- New browser code in `studio/`, bundled into `dist/studio/` as part of `npm run build`. It imports the core directly, so the core boundary test keeps covering the code the browser runs.
- New dev dependencies for bundling the browser code and for the code editor component (see design.md).
- The preview loads draw.io from `embed.diagrams.net`, so the studio needs internet access. The CLI itself still works offline.
