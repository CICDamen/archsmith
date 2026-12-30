# Tasks

## 1. Feedback store

- [x] 1.1 Add `src/cli/feedback-store.ts` (`FeedbackStore`: lazy directory creation, append, replace by key, delete with snapshots, list newest first, id checks) following design §3, and verify with `test/feedback-store.test.ts` covering the replace-by-key, delete, restart-persistence and JSONL-per-line cases from the `diagram-feedback` spec
- [x] 1.2 Build diagram snapshots by rendering the spec text with the studio catalogs (`.drawio`, catalog ids used, version), and verify a test asserts the stored `.drawio` is byte-identical to `archsmith render` output for a golden fixture

## 2. Turn records in the chat

- [x] 2.1 Give each assistant display message a `turnId` and keep `{ message, reply, specBefore, specAfter, model }` per turn in `ChatSession`, including stopped and failed turns, cleared by reset, and verify with `test/chat.test.ts` cases using the scripted fake model (edit turn, question-only turn, stopped turn, new chat)

## 3. Server endpoints and CLI option

- [x] 3.1 Add `--feedback-dir` to `archsmith studio` with the default `.archsmith` beside the spec and the not-a-directory startup error, and verify with `test/studio-cli.test.ts` cases for the default, the override and the file-path error
- [x] 3.2 Add `POST/GET /api/feedback`, `GET /api/feedback/:id/spec` and `DELETE /api/feedback/:id` (diagram and turn subjects, element-id validation, rating state in `GET /api/chat`), and verify with `test/studio-server.test.ts` cases including the 403 on a foreign Host, 415 on `text/plain`, and 400 on unknown element ids
- [x] 3.3 Add `GET/PUT /api/lessons`, and verify a server test that a saved lessons text round-trips and that a file edited on disk is returned on the next read

## 4. Lessons in chat turns

- [x] 4.1 Add a `lessons` argument to `ChatModel.runTurn`, read `lessons.md` at turn start in `ChatSession`, send it as a second system block after the cached one in `SdkChatModel`, and verify a test asserts the first block is unchanged, carries `cache_control`, and that no second block is sent without lessons
- [x] 4.2 Pass lessons to `AgentSdkChatModel` through `systemPrompt` on every query, including resumed sessions, and verify with `test/agent-chat.test.ts` using the scripted query function that a lesson added between turns reaches the second query
- [x] 4.3 Add the lessons section to the system prompt rules (follow lessons unless the turn's request says otherwise), and verify the snapshot of the composed prompt in tests

## 5. Learn from feedback

- [x] 5.1 Add a `LessonProposer` interface with an API backend (`messages.parse` and a Zod schema) and an Agent SDK backend (one `propose_lessons` tool), picked like the chat backend, and verify each against a scripted fake returns `{ text, ratingIds }[]` and maps auth errors to the chat's auth help
- [x] 5.2 Add `POST /api/lessons/propose` and `POST /api/lessons/decide` with `learn-state.json` (at most 40 unseen ratings, no model call when none are new, ratings marked seen only when the run is fully decided), and verify server tests for nothing new, accept, edit-then-accept, reject-all and no-credentials

## 6. Page

- [x] 6.1 Add `studio/feedback-controller.ts` (records, rating state per key, open learn run, lessons text) and verify with `test/feedback-controller.test.ts`
- [x] 6.2 Add thumbs to `TopBar` (rating the editor text, or the last rendered text when the spec has errors) and the `FeedbackDialog` with comment, tags and element picker for bad ratings, and verify in the browser that a bad rating with details shows up in `.archsmith/feedback.jsonl`
- [x] 6.3 Add thumbs under each assistant reply in `ChatPanel`, with the saved rating shown after a reload and "Retry with this feedback" on the latest turn only, and verify in the browser that retry sends the prefixed comment as a new turn
- [x] 6.4 Add the `FeedbackPanel` drawer (list with open-spec and delete, lessons editor, "Learn from feedback" with accept/edit/reject per proposal), and verify in the browser that an accepted lesson appears in `lessons.md` and the panel
- [x] 6.5 Extend `test/core-boundary.test.ts` if new browser imports appear, and verify `bun run test` and `bun run build` pass

## 7. Documentation

- [x] 7.1 Document rating, the feedback list, lessons, `--feedback-dir`, the store format and the `.gitignore` advice in `docs/studio.md`, and the `--feedback-dir` option in the CLI help and README, and verify the documented `feedback.jsonl` fields match a record written by the tests

## 8. Integration check

- [x] 8.1 With real Claude credentials, rate two chat turns bad with a shared complaint, run "Learn from feedback", accept the proposal, and verify the next chat turn follows the lesson, with the subscription backend (the API backend has no key to test with)

## Workflow follow-up

- `web-app` is archived, so `spec-chat` exists to gain the requirements here.
- Archive this change after review, then verify `openspec/specs/diagram-feedback` and the updated `spec-chat` and `cli` specs.
