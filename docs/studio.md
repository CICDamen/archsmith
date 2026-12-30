# Studio

The studio is a local web page for writing a diagram spec while you watch the drawing. The spec sits in an editor on the left and a draw.io preview on the right.

## Start it

```sh
archsmith studio examples/cloud-deployment.arch.yaml
```

The command prints the studio's address, `http://127.0.0.1:4321/`, opens it in your default browser and keeps running. Press Ctrl+C in the terminal to stop it.

| Option | Meaning |
|--------|---------|
| `--port <number>` | Serve on another port (default 4321). Use this when 4321 is taken. |
| `--no-open` | Print the address but don't open a browser. |
| `--catalog <file>` | Add a catalog file, as with `render`. Repeat it for several; later files win. |

If the spec file doesn't exist yet, the studio starts with a short example spec and creates the file when you first save:

```sh
archsmith studio diagrams/new.arch.yaml --no-open
```

The directory (`diagrams/` here) must already exist.

## What redraws when

- **While you type:** the preview redraws a moment (300 ms) after you stop typing. You don't need to save first.
- **When the spec has errors:** every problem is listed under the editor with its line and column, and the line gets a red marker. Click a problem to jump to it. The preview keeps the last diagram that rendered until the spec is valid again.
- **When a catalog file changes:** the preview redraws with the new catalog. The studio reads catalog files but never edits them.

The preview is drawn with the same code as `archsmith render`, so what you see is exactly what `render` writes for the same spec and catalogs.

## Saving

Press Ctrl+S (Cmd+S on macOS) or click **Save** to write the editor's text to the spec file. **● unsaved** in the top bar means the editor holds changes that aren't on disk yet. You can save a spec that has errors.

## Changes from outside the studio

The studio watches the spec file, so you can also edit it in another editor or switch branches with git:

- If the editor has no unsaved changes, it loads the new text and redraws.
- If it does, it keeps your text and shows a notice with two choices. **Reload from disk** replaces your text with the file's. **Keep my edits** keeps yours, and your next save overwrites the file.
- A save never silently overwrites a change it hasn't seen. If the file changed after the studio last loaded or saved it, the save is refused and the same notice appears.

## The preview is for looking

You can select shapes in the preview, read their styles and drag groups to check that their contents move along. None of that is saved: the next redraw replaces it with the layout from the spec. To change the drawing, change the spec.

## Requirements and limits

- The preview loads draw.io from `embed.diagrams.net`, so the studio needs internet access. `archsmith render` works offline.
- Each redraw resets the preview's zoom and scroll position.
- The studio listens on `127.0.0.1` only and accepts requests addressed to `localhost` or `127.0.0.1`, so other machines and other websites can't reach it. It reads and writes only the spec file you started it with, and reads only the catalog files you passed.
