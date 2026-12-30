# Tasks

## 1. Model list and per-model settings

- [x] 1.1 Add `src/cli/chat-models.ts` with the four models, their notes, effort and fallback settings, and the custom entry for an `ARCHSMITH_MODEL` outside the list, and verify with `test/chat-models.test.ts` (default, listed env value, custom env value)
- [x] 1.2 Pass the model to `ChatModel.runTurn`. In `SdkChatModel`, set effort per model and leave out `fallbacks` and the beta header for Haiku 5.5. Verify with tests asserting the request body for Opus, Haiku and Fable.
- [x] 1.3 Pass the model to every `query()` in `AgentSdkChatModel`, including resumed sessions, and verify with `test/agent-chat.test.ts` using the scripted query function

## 2. Session and server

- [x] 2.1 Add `currentModel` and `setModel` to `ChatSession` (refused while a turn runs, kept by reset), and record the model on each assistant display message. Verify with `test/chat.test.ts` cases for switch, refuse-while-running, new chat keeps the model, and the history passed unchanged across a switch.
- [x] 2.2 Accept `model` on `POST /api/chat` and `PUT /api/chat/model` (400 for an unknown id, no model call; 409 mid-turn), and return `models`, `currentModel` and per-reply models from `GET /api/chat`. Verify with `test/studio-server.test.ts`.
- [x] 2.3 Add the `model_unavailable` error kind for model 404s, model-related 400s and Claude Code model errors, and verify with tests that a scripted rejection shows the model's name and leaves the spec unchanged

## 3. Page

- [x] 3.1 Hold the available models and the chosen model in `chat-controller.ts`, send the choice with each message, and verify with `test/chat-controller.test.ts`
- [x] 3.2 Add the model menu to `ChatPanel`'s header (disabled while running) and the model label on replies, and verify in the browser that switching, reload and New chat behave as in the spec
- [x] 3.3 Document the menu, the four models, what `ARCHSMITH_MODEL` does now, and the cache cost of switching in `docs/studio.md`, and verify `bun run test` and `bun run build` pass

## 4. Integration check

- [x] 4.1 With real credentials, run a turn on Opus 5.6, switch to Haiku 5.5 for a follow-up that refers to the first turn, and check both reply labels, on the subscription backend (the API backend is covered by unit tests only)

## Workflow follow-up

- Archive `web-app` before this change, since `spec-chat` gains requirements here.
