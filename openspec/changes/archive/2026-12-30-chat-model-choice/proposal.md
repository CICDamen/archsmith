# Proposal

## Why

The chat runs every turn on one model, chosen with `ARCHSMITH_MODEL` before the studio starts. Different edits suit different models: renaming a label or moving a node doesn't need Opus, while redesigning a whole diagram may be worth Fable. Today, switching means stopping the studio, setting the variable and losing the conversation. Choosing the model in the chat panel, for the next message, makes the cost and quality trade-off a per-request decision.

## What Changes

- A **model menu** in the chat panel header lists Claude Opus 5.6 (the default), Claude Sonnet 5.6, Claude Haiku 5.5 and Claude Fable 5.2, each with a short note on when to use it.
- The choice applies **from the next message** and the conversation continues: earlier turns stay in the history.
- The menu is disabled while a turn runs. The choice lasts as long as the studio process, survives a page reload, and stays when "New chat" starts a new conversation.
- Each assistant reply shows which model wrote it.
- `ARCHSMITH_MODEL` sets the model the menu starts on. A value that isn't in the list is added to the menu under its id, so existing setups such as `claude-opus-5-5` for zero data retention keep working.
- When the chosen model can't be used (for example, Opus 5.6 or Fable 5.2 under zero data retention, or a model the subscription doesn't include), the chat says so in plain words, names the model, and suggests picking another. No spec text changes.
- Both chat backends (Claude API and Claude subscription) honour the choice.

Out of scope: choosing effort or thinking settings in the UI, a model list fetched live from the API or Claude Code, remembering the choice across studio restarts, and per-model cost display.

Depends on `web-app` (the chat and its `spec-chat` capability) and should be archived after it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `spec-chat`: choosing the model for chat turns, showing which model answered, and the error when a chosen model is unavailable.

## Impact

- Server: `POST /api/chat` takes an optional `model`, checked against the allowed list. `GET /api/chat` returns the models, the current choice, and the model of each reply. `ChatSession` keeps the current model.
- Backends: `ChatModel.runTurn` gets the model for each turn. `SdkChatModel` picks per-model settings (no `fallbacks` for Haiku 5.5, which has no server-side fallback; effort `high` for Fable 5.2, `medium` otherwise). `AgentSdkChatModel` passes the model to each Claude Code query, including resumed sessions.
- Page: a model menu in `ChatPanel`'s header, and a model label on replies.
- Cost: the first turn after a switch can't use the prompt cache, because the cache belongs to one model. Fable 5.2 costs about twice as much as Opus 5.6 per token, and the menu note says so.
- Docs: `docs/studio.md` describes the menu and what `ARCHSMITH_MODEL` now does.
- No new dependencies.
