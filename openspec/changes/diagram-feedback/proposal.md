# Proposal

## Why

With the `web-app` change, most diagrams come out of chat turns. When one comes out well or badly, nothing remembers it: the next chat makes the same mistake (an odd grouping, a renamed id, a crowded layout), and nothing is collected that later work on layout or prompts could learn from. A quick good/bad signal, saved with the diagram it was about, gives archsmith a record to learn from. Turning that record into a short set of rules the chat follows means the studio gets better the more it's used.

## What Changes

- **Rate a diagram:** thumbs up or down in the top bar rates the diagram as it is now. A down rating asks for an optional comment, optional tags (`layout`, `grouping`, `services`, `labels`, `flows`) and optionally the nodes, groups or flows it's about.
- **Rate a chat turn:** every assistant reply in the chat panel gets thumbs up or down. A turn's rating saves the spec before and after the turn along with the request and reply, so good and bad edits are kept as before/after pairs.
- **Retry with feedback:** a down rating on the latest turn offers to send its comment back to the chat as the next message.
- **Feedback store:** each rating is saved on disk with what it rated: the spec text, the rendered `.drawio`, catalog ids, model and archsmith version. It goes to `.archsmith/` next to the spec by default, or to a directory given with the new `--feedback-dir` option, so several specs can share one store. The studio lists the saved feedback and can delete an entry.
- **Lessons:** a "Learn from feedback" action asks Claude to turn feedback it hasn't seen yet into short proposed rules ("Keep data stores in a Storage group"). The user accepts, edits or rejects each one. Accepted rules go into a plain `lessons.md` in the feedback directory, which the user can also edit by hand.
- **Chat follows lessons:** every chat turn includes the current lessons, so accepted feedback changes how Claude edits from the next turn.

Out of scope: tuning the layout engine from ratings, ratings or lessons shared between people or machines, rating edits made by hand in the editor apart from the whole-diagram rating, picking elements on the draw.io canvas (the embed doesn't report selections, so elements are picked from a list), and a CLI for exporting feedback. The store is documented JSONL that other tools can read directly.

Depends on `web-app`: it builds on its chat, its page and its `spec-chat` capability, and should be archived after it.

## Capabilities

### New Capabilities
- `diagram-feedback`: rating diagrams and chat turns in the studio, what each rating stores and where, listing and deleting feedback, and turning feedback into lessons the user approves.

### Modified Capabilities
- `spec-chat`: chat turns follow the accepted lessons, and a down-rated turn can be retried with its comment.
- `cli`: `archsmith studio` takes a `--feedback-dir <dir>` option.

## Impact

- Server: new `/api/feedback` and `/api/lessons` endpoints in `src/cli/studio-server.ts`, under the same local-only rules. A new feedback store module in `src/cli/` writes to the feedback directory. `ChatSession` keeps each turn's spec before and after, so a turn can be rated after later edits or undo.
- Chat: the system prompt gets a second block with the lessons. The large cached block stays the same, so lessons don't break its cache.
- Page: rating controls in `TopBar` and `ChatPanel`, a feedback dialog, and a Feedback panel with the list, "Learn from feedback" and the lessons editor.
- Data: feedback stays on disk on the user's machine. "Learn from feedback" sends feedback comments and spec snapshots to Claude, the same way chat already sends spec text. Docs say whether to commit `.archsmith/` (lessons: yes; feedback snapshots: your choice).
- No new dependencies.
