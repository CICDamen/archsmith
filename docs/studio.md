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
| `--feedback-dir <dir>` | Keep ratings and lessons in this directory instead of `.archsmith/` next to the spec (or in the workspace). A relative path is taken from the current directory. |
| `--host <address>` | Listen on this address instead of `127.0.0.1`, such as `0.0.0.0` in a container. On any other address than a loopback one, the command prints `listening on <address>:<port>` and opens no browser. |
| `--allowed-host <name>` | Also serve requests addressed to this host name, such as the name a proxy forwards. Repeat it for several. Give a bare name like `archsmith.example.com`, without scheme, port or path. |

The `ARCHSMITH_ALLOWED_HOSTS` environment variable adds host names too, separated by commas: `ARCHSMITH_ALLOWED_HOSTS=archsmith.example.com,studio.example.org`.

If the spec file doesn't exist yet, the studio starts with a short example spec and creates the file when you first save:

```sh
archsmith studio diagrams/new.arch.yaml --no-open
```

The directory (`diagrams/` here) must already exist.

### A workspace of diagrams

Give a directory instead of a file to work on all the diagrams in it from one studio:

```sh
archsmith studio diagrams/
```

Every `*.arch.yaml` file directly in the directory is a diagram. Other files, dotfiles and subdirectories are left alone. The page opens the most recently changed diagram, and its address names the open one (`/?d=checkout.arch.yaml`), so a reload or a bookmark opens the same diagram. Each diagram has its own chat. Ratings and lessons are kept in `diagrams/.archsmith/`, shared by every diagram.

### Install it as an app

The studio page can be installed as an app with its own window and Dock icon. With the studio open in the browser:

- **Safari on macOS:** File > Add to Dock, then click Add.
- **Chrome or Edge:** the install icon at the right of the address bar, or the menu's Cast, save and share > Install page as app.

The app opens the studio at the address it was installed from, so install it from the address you will keep using: the hosted address, or `http://127.0.0.1:4321/` for a studio you start on that port. The studio has to be running for the app to open it.

## The page

- **Top bar:** the spec's file name, which opens the diagram menu in a workspace, **Unsaved** when the editor holds changes that aren't on disk, the problem count, thumbs up and down to rate the diagram, **Feedback** to open the feedback panel, **Spec** to open the editor, and **Save**.
- **Canvas:** the draw.io preview of the spec.
- **Chat:** the conversation with Claude, on the right.
- **Spec drawer:** the YAML editor. It slides over the canvas when you click **Spec** and is closed when the studio opens.
- **Feedback panel:** your ratings and lessons. It slides over the canvas from the right when you click **Feedback**.

On a phone, the top bar shows icons only, and a tab bar at the bottom switches between **Diagram** and **Chat**. A dot on **Chat** means Claude is working. **Spec**, **Feedback** and a problem's line open over the diagram.

In a workspace, the diagram menu lists the diagrams with their titles, newest first. Pick one to open it. **New diagram…** asks for a name, turns it into a file name ("Checkout flow" becomes `checkout-flow.arch.yaml`), writes the example spec to it and opens it. **Delete this diagram** removes the open diagram's file and chat after you confirm, and keeps its ratings. If the editor holds unsaved changes, opening, creating or deleting a diagram first asks whether to discard them or stay. A diagram another program writes into the directory appears in the menu without a reload. With no diagrams yet, the page offers **Create your first diagram**.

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

## Feedback and lessons

Rate what you see so Claude learns how you like your diagrams.

### Rate

- **The diagram:** the thumbs in the top bar rate the editor text, saved or not. While the spec has problems, they rate the last diagram that rendered. Rating a spec doesn't save it.
- **A chat reply:** the thumbs under each reply rate that turn. The rating keeps your message, the reply, and the spec before and after the turn, even if you changed or undid the edits since.

A thumbs down saves a bad rating right away and then asks what's wrong: a comment, tags (`layout`, `grouping`, `services`, `labels`, `flows`) and the nodes, groups or flows it's about. All of it is optional; **Skip** keeps the bare rating. Click the selected thumbs down again to edit the details.

Rating the same diagram text or the same reply again replaces the earlier rating. The thumbs show the saved rating, also after a reload.

When you rate the latest reply bad with a comment, **Retry with this feedback** appears under it. It sends `Feedback on your last change: <your comment>` as your next message.

### Learn from feedback

In the feedback panel, **Learn from feedback** sends the ratings no earlier run has looked at to Claude, with their comments, tags and spec snapshots, and asks for short lessons. Each proposal shows the ratings it came from. For each one, edit the wording if you like, then **Accept** or **Reject** it, and click **Save decisions**. Accepted lessons are added to `lessons.md`. Once you save the decisions, those ratings are not sent again. When there are no new ratings, the panel says so and Claude isn't called. A run looks at up to 40 ratings; the rest wait for the next run.

Learn from feedback uses the same credentials and the model picked in the chat.

### Lessons

The **Lessons** box in the panel shows `lessons.md`. Edit it and click **Save**, or edit the file in another editor. Every chat turn reads the file when it starts and gives the lessons to Claude as rules. What you ask for in the turn wins over a lesson: with the lesson "Put data stores in a Storage group", asking for a database outside any group still puts it outside.

### The list

The panel lists every rating in the feedback directory, newest first, with its time, what was rated, the spec file, and the comment, tags and parts. **Open spec** shows the rated spec text, read-only. **Delete** removes the rating and its snapshots.

### Where it's stored

Ratings and lessons live in `.archsmith/` next to the spec, or in the directory given with `--feedback-dir`. The studio creates the directory on the first rating and writes nowhere else for feedback. Several studios can share one directory, and each lists the others' ratings.

```
.archsmith/
  feedback.jsonl                     one JSON record per line
  lessons.md                         the lessons, one "- " line each
  learn-state.json                   ids of the ratings Learn from feedback has looked at
  snapshots/<id>.arch.yaml           the rated spec text
  snapshots/<id>.before.arch.yaml    the spec before the turn, for chat replies
  snapshots/<id>.drawio              what `archsmith render` gives for the rated spec
```

A record in `feedback.jsonl`:

| Field | Meaning |
|-------|---------|
| `id` | The rating's id; its snapshot files are named after it. |
| `time` | When it was saved, as an ISO 8601 time. |
| `rating` | `good` or `bad`. |
| `subject` | `diagram` or `turn` (a chat reply). |
| `specFile` | The spec file the studio was started with; in a workspace, the diagram's file name. |
| `key` | What was rated: `diagram:<sha256 of the spec text>` or `turn:<turn id>`. Rating the same key again replaces the record. |
| `files` | Paths of the snapshots, relative to the feedback directory: `spec`, and `before` and `drawio` when present. There is no `drawio` for a spec that doesn't render. |
| `catalogIds` | The catalog entries the spec uses. |
| `archsmithVersion` | The archsmith version that saved it. |
| `model` | For a reply, the model that wrote it. |
| `message`, `reply` | For a reply, your message and Claude's answer. |
| `comment`, `tags`, `elements` | The details of a bad rating, only when given. `elements` holds node and group ids, and `from->to` for flows. |

The `.drawio` snapshot is byte-identical to `archsmith render` of the stored spec with the same catalogs, so other tools can read the directory without archsmith.

Ratings hold spec text and your comments. If your specs are in git, you can commit `lessons.md` so the lessons travel with the specs, and add the rest to `.gitignore`:

```
.archsmith/*
!.archsmith/lessons.md
```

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

## Hosting

The repository builds a container image that runs the studio in workspace mode on `/workspace`, listening on `0.0.0.0:4321`:

```sh
docker build -t archsmith .
docker run --read-only --tmpfs /tmp --user 1000:1000 \
  -v "$PWD/diagrams:/workspace" -p 4321:4321 \
  -e ARCHSMITH_ALLOWED_HOSTS=localhost \
  -e CLAUDE_CODE_OAUTH_TOKEN \
  -e ARCHSMITH_USERNAME -e ARCHSMITH_PASSWORD \
  archsmith
```

Then open `http://localhost:4321/`. The mounted directory must be writable by uid 1000. Ratings and lessons go to its `.archsmith/`. Set `ARCHSMITH_ALLOWED_HOSTS` to the host name your proxy forwards, and pass Claude credentials as environment variables (`CLAUDE_CODE_OAUTH_TOKEN`, or `ANTHROPIC_API_KEY`). `/healthz` answers `ok` for liveness and readiness probes.

### Sign-in

Set `ARCHSMITH_USERNAME` and `ARCHSMITH_PASSWORD` together to make the studio ask for that username and password before it shows anything, and print `Sign-in: required, as <username>` when it starts. Without them it has no sign-in; then only expose it on a network you trust, such as a tailnet, or behind a proxy that authenticates.

- Signing in sets a session cookie that lasts 30 days. It is `HttpOnly` and `SameSite=Lax`, and `Secure` when the proxy forwards `X-Forwarded-Proto: https`.
- The key that signs sessions is kept in `session-key` in the feedback directory, so sessions outlast a restart. Changing the password ends every session.
- After 10 failed attempts within 15 minutes, sign-in pauses for the rest of those 15 minutes, for every username.
- The sign-out button at the right of the top bar ends the session in that browser. Delete `session-key` to end every session.
- `/healthz`, the sign-in page, its stylesheet, the icons and the app manifest need no session. Everything else answers 401, or sends a page to the sign-in page and back again afterwards.

Pass the password as an environment variable, never on the command line, and serve the studio over HTTPS so it isn't sent in the clear.

### Published images

The `Images` workflow builds the image for `linux/amd64` on every push to `main`, and when run by hand. It pushes two tags to the GitHub Container Registry:

- `ghcr.io/cicdamen/archsmith:main`, the latest build
- `ghcr.io/cicdamen/archsmith:<version>-<commit>`, for example `0.1.0-27df5a7c1e2b`, which never moves

After the first push, the package is private. To let a cluster pull it without a pull secret, make it public once: on GitHub, open the package from the repository's **Packages** list, then **Package settings** > **Change visibility** > **Public**.

## Requirements and limits

- The canvas loads draw.io from `embed.diagrams.net`, and the chat calls the Claude API, so the studio needs internet access. `archsmith render` works offline.
- Each redraw resets the canvas's zoom and scroll position.
- One chat turn runs at a time, also across browser tabs and, in a workspace, across diagrams. Sending while Claude works on another diagram says which one is busy.
- By default the studio listens on `127.0.0.1` only and accepts requests addressed to `localhost`, `127.0.0.1` or `[::1]`, so other machines and other websites can't reach it. `--host` and `--allowed-host` open it to other addresses and names. Without `ARCHSMITH_USERNAME` and `ARCHSMITH_PASSWORD` it has no sign-in: put it behind something that limits who can reach it, such as a private network. `/healthz` answers `ok` for any host, for health checks.
- It reads and writes only the spec file you started it with, or the diagram files directly in the workspace, and the feedback directory. It reads only the catalog files you passed and the icon files they name. Feedback leaves your machine only when you click **Learn from feedback**.
