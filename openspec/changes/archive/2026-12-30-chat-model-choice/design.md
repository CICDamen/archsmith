# Design

## Context

This builds on the `web-app` change (branch `openspec/web-app`, PR #3):

- `defaultChatModel(env)` in `src/cli/commands.ts` builds one `ChatModel` at startup: `AgentSdkChatModel` when `CLAUDE_CODE_OAUTH_TOKEN` is set, `SdkChatModel` otherwise. Each takes a fixed `model` (from `ARCHSMITH_MODEL`, else `DEFAULT_MODEL = "claude-opus-5-6"`).
- `SdkChatModel` runs the SDK tool runner with adaptive thinking, `effort: "medium"`, the `server-side-fallback-2026-07-01` beta with `fallbacks: "default"`, and a cached system block. The model history in `ChatSession` is append-only.
- `AgentSdkChatModel` calls Claude Code's `query()` per turn with `model`, and resumes the conversation by session id.
- `GET /api/chat` returns `{ messages, running }`, and `DisplayMessage` has no model field.

See proposal.md for why, and `specs/spec-chat` for the required behaviour.

## Goals / Non-Goals

**Goals:**
- One model list, defined once on the server, used by both backends and the page.
- Switching mid-conversation without editing history.

**Non-Goals:**
- Asking Claude Code (`supportedModels()`) or the Models API for the list at runtime. See decision 1.
- Effort or thinking controls in the UI.

## Decisions

### 1. A fixed list on the server
`src/cli/chat-models.ts` exports the list: `{ id, name, note, effort, fallbacks }` for `claude-opus-5-6` (default; effort `medium`; fallbacks `"default"`), `claude-sonnet-5-6` (`medium`; `"default"`), `claude-haiku-5-5` (`medium`; no fallbacks) and `claude-fable-5-2` (`high`; `"default"`). If `ARCHSMITH_MODEL` names something else, a custom entry `{ id, name: id }` with Opus-like settings is added.
*Alternatives:*
- Claude Code's `supportedModels()` lives on a running `Query`, so listing models would start a Claude Code process before any turn, and it covers only the subscription backend.
- `client.models.list()` covers only the API backend and needs credentials just to draw the menu.

A fixed list is predictable, works without credentials, and errors at turn time cover models an account can't use (decision 5).

### 2. Per-model settings
- **Effort:** Fable 5.2 starts at `high`, its recommended starting point. The others stay at `medium`, as today.
- **Fallbacks:** Haiku 5.5 has no server-side refusal fallback, so its requests omit `fallbacks` and the beta header. A refusal then ends the turn with the existing `refusal` error.
- Thinking stays adaptive (the default on all four), and `max_tokens` stays at 64000.

### 3. The model travels with the turn
`ChatModel.runTurn` gets `model: ChatModelInfo` (id plus settings). `ChatSession` holds `currentModel`, changed through `setModel(id)`, which throws while a turn runs. `PUT /api/chat/model` takes `{ model }`, checks it against the list (400 if unknown, 409 while a turn runs) and makes it the current model, so a choice survives a reload before any message is sent. `POST /api/chat` also takes an optional `model`, checked the same way and applied before the turn starts, so a turn always runs on the model the page shows. `GET /api/chat` adds `models`, `currentModel`, and a `model` id on each assistant `DisplayMessage`. "New chat" resets the conversation, not `currentModel`.

### 4. History across models
`SdkChatModel` sends the same append-only history on every turn, so thinking blocks written by an earlier model are passed back unchanged. The API drops, unbilled, any block the current model can't read, so nothing is stripped or edited and the history-editing check still passes. The prompt cache is per model, so the first turn after a switch pays for its prefix again. This is accepted and documented.

`AgentSdkChatModel` passes `model` on every `query()`, including resumed sessions, and Claude Code handles the history. A test with the scripted query function checks that the second query of a resumed session gets the new model.

### 5. Unavailable-model errors
`describeError` gets a case for `Anthropic.NotFoundError`, and for `Anthropic.BadRequestError` when the error is about the model (its type is `invalid_request_error` and the message mentions the model id or data retention). These produce a new error kind, `model_unavailable`, with the message "<name> isn't available for this account (<API reason>). Pick another model from the menu." On the subscription backend, a Claude Code result error that names the model maps to the same kind. The page shows it like the other errors, with the menu next to it.

### 6. Page
`ChatPanel`'s header gets a compact menu: a button with the current model's name that opens a list of names and notes. It is disabled while `running`. The chosen id is held in `chat-controller.ts` state, initialised from `GET /api/chat`, and sent with each message. Replies show a small grey model label under the text. No new dependencies; the menu is a plain popover like `ProblemsPopover`.

## Risks / Trade-offs

- [The fixed list goes stale as models change] → It's one file, and `ARCHSMITH_MODEL` covers anything missing until the list is updated.
- [Fable 5.2 is pricier and its turns can run longer] → The menu note says so. The 12-step limit and Stop still apply.
- [Claude Code may ignore `model` on a resumed session] → Covered by the scripted-query test, and checked once by hand with a real token. If it's ignored, the backend can use the streaming-input `setModel()` instead.
- [The model-error check matches on the message text] → It's limited to `invalid_request_error` 400s and 404s. Anything it misses still shows as the generic API error, which includes the API's reason.

## Migration Plan

Additive. Without a menu choice, turns run on the same model as today (`ARCHSMITH_MODEL` or Opus 5.6). Rollback means reverting the change.
