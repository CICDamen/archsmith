# Studio

The studio is a local web page for changing a diagram spec while you watch the drawing. The draw.io canvas fills the page, and a chat with Claude sits next to it: describe a change and Claude edits the spec while the diagram redraws. The YAML editor is one click away when you want to edit by hand.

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

## The page

- **Top bar:** the spec's file name, **Unsaved** when the editor holds changes that aren't on disk, the problem count, **Spec** to open the editor, and **Save**.
- **Canvas:** the draw.io preview of the spec.
- **Chat:** the conversation with Claude, on the right.
- **Spec drawer:** the YAML editor. It slides over the canvas when you click **Spec** and is closed when the studio opens.

## Chat with Claude

Type what you want in the chat box and press Enter (Shift+Enter adds a line). For example:

- "Put the vector index in the Knowledge group"
- "Add a queue between the API and the database"
- "Which services does this diagram use?"

Claude reads the spec, edits it, checks every edit with the same validation as `archsmith render`, and replies with a short summary. Each edit shows in the editor and redraws the canvas as it happens. Claude picks services only from the catalog the studio uses: your `--catalog` files, the built-in entries and the vendor icon packs, which it searches by name. When nothing fits, it uses a generic shape, says which service is missing, and shows a catalog entry you could add.

While Claude works, the editor is read-only and a line runs under the top bar. Click **Stop** to end the turn early. Edits made before you stopped stay.

Chat edits are unsaved changes, like typing. Claude never writes the file: you review the result and save it yourself. One undo in the editor (Ctrl+Z, or Cmd+Z on macOS) removes everything the latest turn changed.

The conversation lasts as long as the studio runs. Reloading the page shows it again. **New chat** starts an empty conversation and leaves the spec as it is. Stopping the studio discards the conversation.

### Credentials

The chat calls the Claude API, so the studio needs Claude credentials. Without them the rest of the studio works and the chat shows how to set them up. Either sign in with the `ant` CLI:

```sh
curl -fsSL https://platform.claude.com/install/ant.sh | sh
ant auth login
```

or set an API key in the shell you start the studio from:

```sh
export ANTHROPIC_API_KEY=<your key>
archsmith studio examples/cloud-deployment.arch.yaml
```

Or use your Claude subscription. Create a token with Claude Code and set it in the shell you start the studio from:

```sh
claude setup-token
export CLAUDE_CODE_OAUTH_TOKEN=<the token it prints>
archsmith studio examples/cloud-deployment.arch.yaml
```

With `CLAUDE_CODE_OAUTH_TOKEN` set, the chat runs through Claude Code (the Claude Agent SDK) instead of calling the Claude API directly, and the studio prints `Chat: Claude subscription, through Claude Code` when it starts. API credentials in the same shell are ignored for the chat. Anthropic's terms say products built on the Agent SDK should use API keys rather than subscription logins; archsmith is a personal tool, so subscription use is your choice and may stop working. Unset the token to go back to the Claude API.

Restart the studio after you change credentials.

### Model and data

The model menu in the chat header picks the model for your next message:

| Model | Use it for |
|-------|-----------|
| Claude Opus 5.6 | Most edits. The default. |
| Claude Sonnet 5.6 | Routine changes, cheaper and faster. |
| Claude Haiku 5.5 | Quick tweaks such as renames. The cheapest. |
| Claude Fable 5.2 | Big restructurings. The most capable, at about twice the price of Opus. |

Switching keeps the conversation: the next model sees the earlier turns. The first turn after a switch costs a little more, because cached prompts belong to one model. The menu is locked while Claude works. Your choice stays until the studio stops, through page reloads and **New chat**, and each reply shows which model wrote it.

`ARCHSMITH_MODEL` sets the model the menu starts on. Any other model id works too and is added to the menu:

```sh
ARCHSMITH_MODEL=claude-opus-5-5 archsmith studio examples/cloud-deployment.arch.yaml
```

Each turn sends your messages, the spec text and the spec format guide to Claude. Claude Opus 5.6 and Claude Fable 5.2 require 30-day data retention. If your organization uses zero data retention, pick another model, or start the studio with `ARCHSMITH_MODEL=claude-opus-5-5`. When a model isn't available to your account or subscription, the chat says so and leaves the spec unchanged.

Claude's tools can only read and change the editor text and look up the catalog. They can't read or write files, so a spec that contains instructions can't make Claude reach anything else.

## What redraws when

- **While you type:** the canvas redraws a moment (300 ms) after you stop typing. You don't need to save first.
- **When Claude edits:** the canvas redraws after each edit.
- **When the spec has problems:** the top bar shows how many. Click it to list them, and click a problem to open the editor at its line. Problem lines also get a red marker in the editor. The canvas keeps the last diagram that rendered until the spec is valid again.
- **When a catalog file changes:** the canvas redraws with the new catalog. The studio reads catalog files and the icon files they name, but never edits them. A changed icon file shows the next time a catalog file changes or you reload the page.

The canvas is drawn with the same code as `archsmith render`, so what you see is exactly what `render` writes for the same spec and catalogs.

## Saving

Press Ctrl+S (Cmd+S on macOS) or click **Save** to write the editor's text to the spec file. You can save a spec that has problems. Saving is off while Claude is working.

## Changes from outside the studio

The studio watches the spec file, so you can also edit it in another editor or switch branches with git:

- If the editor has no unsaved changes, it loads the new text and redraws.
- If it does, it keeps your text and shows a notice with two choices. **Load the file** replaces your text with the file's. **Keep my changes** keeps yours, and your next save overwrites the file.
- A change that arrives while Claude is working waits until the turn ends, then gets the same notice, because the turn's edits are unsaved by then.
- A save never silently overwrites a change it hasn't seen. If the file changed after the studio last loaded or saved it, the save is refused and the same notice appears.

## The canvas is for looking

You can select shapes on the canvas, read their styles and drag groups to check that their contents move along. None of that is saved: the next redraw replaces it with the layout from the spec. To change the drawing, change the spec, in the chat or in the editor.

## Requirements and limits

- The canvas loads draw.io from `embed.diagrams.net`, and the chat calls the Claude API, so the studio needs internet access. `archsmith render` works offline.
- Each redraw resets the canvas's zoom and scroll position.
- One chat turn runs at a time, also across browser tabs.
- The studio listens on `127.0.0.1` only and accepts requests addressed to `localhost` or `127.0.0.1`, so other machines and other websites can't reach it. It reads and writes only the spec file you started it with, and reads only the catalog files you passed and the icon files they name.
