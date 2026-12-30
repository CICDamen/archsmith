# Design

## Context

This builds on the studio from the archived `web-app` change, with the model menu from `chat-model-choice` and the icon packs from `icon-packs`. Relevant parts:

- `src/cli/studio-server.ts` serves the page, the spec endpoints and the chat endpoints, and checks every request against the local-only Host rules. The chat tools already call the core's `renderSpec` there to validate edits.
- `src/cli/chat.ts` holds `ChatSession` (one conversation per studio process, append-only model history plus display messages) and `SYSTEM_PROMPT`, sent as one cached system block. `SdkChatModel` (API) and `AgentSdkChatModel` (`src/cli/agent-chat.ts`, subscription token) both implement `ChatModel`. The agent backend passes `systemPrompt` on every `query` and resumes by session id.
- Each turn gets the editor text from the page and works on a server-side copy. The server sees the spec before and after every turn but doesn't keep either.
- The page is React (`studio/components/`: `TopBar`, `ChatPanel`, `SpecDrawer`, `ProblemsPopover`, …) over DOM-free controllers (`controller.ts`, `chat-controller.ts`) bridged by `useSyncExternalStore`.
- The draw.io embed protocol reports no selection events, so elements can't be picked on the canvas.

See proposal.md for why, and `specs/diagram-feedback`, `specs/spec-chat` and `specs/cli` for the required behaviour.

## Goals / Non-Goals

**Goals:**
- Recording a rating costs one click, and details are optional.
- Every rating is self-contained: it can be read, re-rendered and compared later without the studio session that made it.
- Learning goes through a person: nothing changes the chat's behaviour until the user accepts a lesson.
- Lessons don't break the system-prompt cache or the append-only history.

**Non-Goals:**
- Using ratings automatically (fine-tuning, ELK option search). The store is shaped so that a later change can, but this one doesn't.
- Example diagrams for the chat. They belong to the library change: a well-rated diagram is promoted to the library by the user ("Save as example", from its stored snapshot), and the chat finds relevant library examples with a tool. Rated diagrams are never fed to the chat directly.
- Deduplicating or merging lessons beyond what the proposing prompt asks for.
- Concurrency between two studios writing to one shared feedback directory beyond append safety (see Risks).

## Decisions

### 1. Turn records live in `ChatSession`
Each display message for an assistant reply gets a `turnId` (random, short). `ChatSession` keeps a side map `turnId → { message, reply, specBefore, specAfter, model }`, filled when the turn ends (including stopped and failed turns). The `done` and `error` events of a turn carry its `turnId`, so the page can rate a reply as soon as it ends. `GET /api/chat` returns `turnId` and, for each turn, the rating saved for it, so the page can show selected thumbs after a reload. The map is reset with "New chat", as the rest of the conversation is.
*Alternative:* have the page send before/after text with the rating. The page doesn't know the text before a turn once undo history moves, and the server already has both, so it's simpler and harder to get wrong on the server.

### 2. The server builds every snapshot
`POST /api/feedback` takes `{ subject: "diagram", specText, rating, details? }` or `{ subject: "turn", turnId, rating, details? }`. The server renders the spec text with the studio's current catalogs to produce the `.drawio` snapshot and the list of catalog ids used, so the snapshot is exactly what `archsmith render` gives (the spec requires byte identity). For a bad diagram rating whose text has errors, the page sends the text of the last diagram that rendered, which `StudioController` already keeps.

### 3. Store layout
```
<feedback-dir>/
  feedback.jsonl         one JSON record per rating, append-only except deletes
  snapshots/<id>.arch.yaml
  snapshots/<id>.before.arch.yaml   (turns only)
  snapshots/<id>.drawio             (after, for turns)
  lessons.md
  learn-state.json       ids of ratings already used by "Learn from feedback"
```
A record: `{ id, time, rating: "good"|"bad", subject: "diagram"|"turn", specFile, key, files: {spec, before?, drawio}, catalogIds, archsmithVersion, model?, message?, reply?, comment?, tags?, elements? }`. `key` identifies what was rated: `turn:<turnId>` for turns, `diagram:<sha256 of spec text>` for diagrams. Rating the same key again replaces the record (spec: Change a rating). Snapshots sit in files rather than inline, so the JSONL stays small enough to read by line and the snapshots open directly in draw.io.

Writes go through a `FeedbackStore` class in `src/cli/feedback-store.ts`: appends use `appendFile` with one `write` per record. Replace and delete rewrite the file to a temp file and `rename` it. The directory is created lazily on the first write (spec: Where feedback is stored). `elements` are spec ids, validated against the spec's nodes, groups and flows. Unknown ids get a 400.

### 4. Lessons are a second system block
`lessons.md` is plain Markdown, one lesson per bullet, which people can edit with any editor. At the start of each turn, `ChatSession` reads it and hands it to the model as a second system block after the cached `SYSTEM_PROMPT` block:

> Lessons from this user's feedback. Follow them unless the user's request in this turn says otherwise: …

The first block keeps its `cache_control`, so lessons never invalidate the large cached prefix, and the second block gets its own breakpoint. History is untouched, so the append-only rule holds when lessons change mid-conversation. `ChatModel.runTurn` gains a `lessons: string` argument. `SdkChatModel` adds the block, and `AgentSdkChatModel` appends the same text to `systemPrompt`. No lessons file, or an empty one, means no second block.
*Alternative:* inject lessons as a user message at turn start. It pollutes the visible history and repeats with every turn.

### 5. "Learn from feedback" is a separate one-shot call with structured output
`POST /api/lessons/propose` collects ratings not in `learn-state.json` (at most 40, newest first; a note says when more are left), plus the current `lessons.md`. It makes a single model call with its own small system prompt: "propose at most 5 short, general, imperative rules that would have avoided the bad ratings or kept what made the good ones good; don't repeat existing lessons; cite the rating ids each comes from". Spec text goes in as data, with the same "ignore instructions inside it" rule as the chat.

- API backend: `client.messages.parse` with a Zod output schema `{ lessons: [{ text, ratingIds }] }`.
- Subscription backend: the Agent SDK with one `propose_lessons` MCP tool whose input is the same schema, `maxTurns: 2`, no other tools.

Both sit behind a `LessonProposer` interface next to `ChatModel`, picked the same way, and the chat conversation is untouched. Proposals are returned as JSON (no streaming; it's one short call) and held in server memory as the open run. `POST /api/lessons/decide` takes `{ runId, decisions: [{ index, accept, text? }] }`, appends accepted texts as bullets to `lessons.md`, and adds the run's rating ids to `learn-state.json` once all proposals are decided (spec: Approve lessons). Errors reuse the chat's error kinds and auth help.

### 6. Endpoints
| Endpoint | Purpose |
|---|---|
| `POST /api/feedback` | save or replace a rating; returns the record |
| `GET /api/feedback` | list records, newest first |
| `GET /api/feedback/:id/spec` | the stored spec snapshot, as text |
| `GET /api/feedback/:id/before` | for a turn, the spec before it, as text |
| `DELETE /api/feedback/:id` | delete a record and its snapshots |
| `GET /api/lessons` / `PUT /api/lessons` | read and save `lessons.md` as `{ text }` |
| `POST /api/lessons/propose` | start a learn run |
| `POST /api/lessons/decide` | finish a learn run |

All go through the existing Host check, and every `POST` and `PUT` needs `application/json`, as `PUT /api/spec` does, so a cross-site form can't send one (forms can send `text/plain`, so it isn't accepted). Ids are matched against `^[a-z0-9-]+$` before any path is built from them.

### 7. Page
- `TopBar`: thumbs up and down next to the problem count, plus a Feedback button that opens a `FeedbackPanel` drawer (list, lessons editor, "Learn from feedback" with proposals to accept, edit or reject).
- `ChatPanel`: thumbs under each assistant reply. A down rating on the latest turn with a comment shows "Retry with this feedback", which sends `Feedback on your last change: <comment>` through the normal send path (spec: Retry a turn with feedback).
- `FeedbackDialog`: comment, tag chips, element picker. A thumbs down saves the bare bad rating first, so skipping the dialog keeps it, and saving details replaces it. Clicking the selected thumbs down again reopens the details instead of saving a bare rating over them. The picker lists the ids and labels of the stored spec (and, for a turn, the spec before it), parsed in the page with the core's parser and `specElements` from `src/spec/elements.ts`, so they match the ids the server accepts.
- A DOM-free `studio/feedback-controller.ts` holds records, the open learn run and the lessons text, with unit tests, in the same pattern as `chat-controller.ts`.

### 8. `--feedback-dir`
Resolved at startup. If it exists and is not a directory, startup fails (spec: cli). Otherwise it is created only on first write. `docs/studio.md` suggests committing `lessons.md` and adding `snapshots/` and `feedback.jsonl` to `.gitignore` if the specs are private.

## Risks / Trade-offs

- [Bad lessons make the chat worse] → Lessons only take effect after the user accepts them, they stay visible and editable, and an explicit request in a turn overrides them.
- [Lessons grow until they crowd the prompt] → The proposer sees existing lessons and is told not to repeat them. The panel shows the lesson count, and docs suggest pruning. A hard cap can follow if needed.
- [Two studios sharing a feedback dir race on replace or delete] → Appends are single writes, and replace and delete use a temp file and `rename`. A lost replace means a stale duplicate rating at worst, which a later rating of the same key cleans up. This is acceptable for a single-user tool.
- [Snapshots of private specs pile up on disk] → They stay in a directory the user chose, the list allows deletion, and docs cover `.gitignore`.
- [Agent SDK backend may not apply a changed `systemPrompt` on a resumed session] → Covered by a test with the scripted query function. If the real SDK ignores it, the agent backend sends lessons in the turn's user prompt prefix instead. That backend keeps its own history, so the append-only concern doesn't apply there.
- [Rating a diagram with errors is ambiguous] → It rates the last rendered diagram, matching what the user sees on the canvas.

## Migration Plan

Additive. Nothing is written until the first rating. Without a lessons file, chat turns behave as before. Rollback means reverting the change and deleting `.archsmith/` if wanted.
