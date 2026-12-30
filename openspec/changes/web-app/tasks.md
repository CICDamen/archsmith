# Tasks

## 1. Build setup

- [x] 1.1 Add `@anthropic-ai/sdk` as a dependency and `react`, `react-dom`, `@types/react`, `@types/react-dom`, `tailwindcss`, `@tailwindcss/cli` and `lucide-react` as dev dependencies, and verify that `bun install` succeeds and `bun run test` still passes
- [x] 1.2 Switch `tsconfig.studio.json` and `scripts/build-studio.mjs` to TSX (`jsx: "automatic"`, entry `studio/main.tsx`) and add the Tailwind CLI step that builds `dist/studio/studio.css` from `studio/app.css`. Verify with a placeholder React component that a clean `bun run build` produces `index.html`, `studio.js` and `studio.css`
- [x] 1.3 Add `scripts/embed-docs.mjs`, which writes `docs/spec-format.md` into a git-ignored generated module and is wired into `build` and `typecheck`, and verify that a clean build creates it
- [x] 1.4 Extend the core boundary allowlist for `studio/` to `react`, `react-dom` and `lucide-react`, and add a check that `@anthropic-ai/sdk` is imported only under `src/cli/`. Verify by temporarily importing the SDK in a studio file and watching the test fail

## 2. Chat tools and turn logic (server)

- [x] 2.1 Implement the working copy and the four tools (`read_spec`, `replace_in_spec`, `write_spec`, `list_catalog`) as `betaZodTool` definitions in `src/cli/chat-tools.ts`, each edit returning diagnostics from `renderSpec` with the studio's catalogs. Verify with unit tests for: line-numbered read, a unique replace, a missing or ambiguous `old_text`, an edit that introduces an unknown service and returns "did you mean", a user-catalog service listed by `list_catalog`, and no tool reaching the file system
- [x] 2.2 Implement `src/cli/chat.ts`: the `ChatModel` interface, the default model on `client.beta.messages.toolRunner` (model, effort, `max_iterations`, fallbacks and system prompt from design.md, cached system prompt with the embedded spec format), the append-only conversation, and mapping SDK errors to the `auth` / `rate_limit` / `network` / `refusal` / `step_limit` / `stopped` kinds. Verify with unit tests using a scripted fake model for: an edit turn emitting `tool`, `spec`, `text` and `done` events; a question turn with no `spec` event; each error kind; stop mid-turn keeping earlier edits and a valid history; and new chat clearing the history

## 3. Chat endpoints

- [x] 3.1 Add `POST /api/chat` (event stream), `POST /api/chat/stop`, `GET /api/chat` and `DELETE /api/chat` to the studio server, with the Host check, the JSON content-type check and 409 for a second concurrent turn. Verify with server tests using the fake model: event order for a turn, 409 on overlap, stop ending the stream with `stopped`, history returned after a turn, empty after DELETE, and 403 with no model call for a foreign Host
- [x] 3.2 Make `archsmith studio` construct the default model, and verify with a CLI test that the studio starts and serves `GET /api/chat` with no credentials set, and that a chat turn without credentials returns an `auth` error naming `ant auth login` and `ANTHROPIC_API_KEY`

## 4. Page logic

- [x] 4.1 Implement `studio/chat-controller.ts` (display messages, running state, event-stream parsing, `spec` callbacks, stop, new chat, restore from `GET /api/chat`), and verify with unit tests over recorded event streams, including split chunks, an error event and a stopped turn
- [x] 4.2 Add the turn behaviour to the studio wiring: hold disk-change events while a turn runs and replay them after, and treat chat edits as edits for dirty state and redraws. Verify with controller-level tests that a disk change during a turn becomes a conflict after it, and that chat edits mark the spec dirty without saving

## 5. React page

- [x] 5.1 Build the controller-to-React adapter (`useSyncExternalStore`) and the `useCodeMirror` hook with read-only mode and per-turn history joining, and verify with a test that three `spec` updates in one turn are undone by a single undo command
- [x] 5.2 Build `App`, the top bar (file name, unsaved marker, problem count, Spec toggle, Save), `Canvas`, `SpecDrawer` (closed by default) and `ProblemsPopover` (click a problem to open the editor at its line) in Tailwind. Verify with `bun run build` and by opening the studio on each example
- [x] 5.3 Build `ChatPanel`: message list with streamed text and tool labels, composer (Enter sends, Shift+Enter adds a new line), Stop while running, New chat, setup instructions for `auth` errors, and plain messages for the other error kinds. Verify with the fake model wired in and by running a real turn against the API
- [x] 5.4 Update `docs/studio.md` and the README for the new layout, the chat, credentials (`ant auth login`, or `ANTHROPIC_API_KEY`), `ARCHSMITH_MODEL`, data retention and the conversation's lifetime. Verify that every command in them runs as written
- [x] 5.5 Add a chat backend on the Claude Agent SDK, chosen when `CLAUDE_CODE_OAUTH_TOKEN` is set, over backend-neutral tool definitions; document it with the terms note. Verify with unit tests for streaming, session resume and reset, error mapping and backend choice, and with one real Claude Code turn without credentials returning the `claude setup-token` message

## 6. Integration

- [x] 6.1 Check each `spec-chat` and changed `studio` scenario by hand in the browser with real credentials, including undo of a turn, Stop, reload keeping the chat, a disk change during a turn and the no-credentials message. Record the results in the PR description

## Workflow follow-up

- Archive the change with `/openspec-archive-change` once it's implemented and reviewed.
- Then: `shape-library` and `drawio-import`, which make "start from a library drawing" possible in the app, then `conventions` and `learn-from-edits`.
