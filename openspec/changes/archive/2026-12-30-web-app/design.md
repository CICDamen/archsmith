# Design

## Context

The studio (see `openspec/specs/studio`) is a Node `http` server in `src/cli/studio-server.ts` plus a plain-TypeScript page in `studio/`. The page's logic sits in two DOM-free, unit-tested modules: `controller.ts` (debounced rendering, render ordering, dirty state, saves, disk conflicts) and `drawio-embed.ts` (the draw.io postMessage protocol). `main.ts` wires them to CodeMirror, the iframe and buttons. The core renders in the browser, and the server only reads, writes and watches files.

See proposal.md for why, and `specs/spec-chat` and `specs/studio` for the required behaviour.

## Goals / Non-Goals

**Goals:**
- A chat that edits the spec through a small set of checked tools, with the API call and credentials kept on the server.
- A canvas-first React page that reuses `controller.ts` and `drawio-embed.ts` unchanged.
- Chat logic that is testable without calling the real API.

**Non-Goals:**
- Saving conversations across studio restarts, or several conversations.
- Letting Claude save, read files or browse the web.
- Model choice in the UI. A `ARCHSMITH_MODEL` environment variable is enough for now.
- Showing Claude's reasoning beyond a working indicator and its tool activity.

## Decisions

### 1. The tool loop runs on the server with the SDK's tool runner
The server owns the conversation and runs each turn with `client.beta.messages.toolRunner({ ..., stream: true })` from `@anthropic-ai/sdk`, with tools defined by `betaZodTool`. The browser never sees credentials. The zero-argument `new Anthropic()` client picks up `ant auth login` profiles or `ANTHROPIC_API_KEY`.
*Alternatives:*
- A hand-written loop gives the same result with more code. The runner still offers per-message hooks (`pushMessages`) if a later change needs approvals.
- Managed Agents would host the loop and a sandbox, but the tools here only touch the editor text held by the local studio, so a remote sandbox adds nothing.
- Calling the API from the browser would expose the key.

### 1a. A second backend runs on a Claude subscription
With `CLAUDE_CODE_OAUTH_TOKEN` set (from `claude setup-token`), the server runs each turn through the Claude Agent SDK instead, which drives Claude Code and accepts a subscription token; the Messages API does not. The same tools are offered as an in-process MCP server, with Claude Code's built-in tools off (`tools: []`), no settings files, `permissionMode: "dontAsk"`, and an empty temporary working directory. Claude Code keeps the conversation, and the backend resumes it by session id; "New chat" drops the id. API credentials are removed from Claude Code's environment so the token is what it uses. Both backends implement one `ChatModel` interface over backend-neutral tool definitions, so the session, endpoints and page don't know which one runs.
*Trade-off:* Anthropic's terms say Agent SDK products should use API keys rather than subscription logins. archsmith is a single-user local tool, so this is the user's choice, documented, and may stop working; unsetting the token falls back to the API.

### 2. Model settings
- Model `claude-opus-5-6`, overridable with `ARCHSMITH_MODEL`.
- Adaptive thinking (the model's default) and `output_config.effort: "medium"`, set explicitly.
- Streaming, with `max_tokens: 64000`.
- `max_iterations: 12` tool steps per turn.
- Server-side refusal fallbacks: beta `server-side-fallback-2026-07-01` with `fallbacks: "default"`.

Opus 5.6 needs 30-day data retention on the API account. docs/studio.md says so and shows `ARCHSMITH_MODEL=claude-opus-5-5` as the option for accounts under zero data retention. Effort starts at `medium` because spec edits are short. It gets raised only if testing shows the model misses multi-step layouts.

### 3. Tools work on a per-turn working copy
The browser sends the current editor text with each message. The server keeps it as the turn's working copy, and the tools act only on that copy:

| Tool | Input | Result |
|---|---|---|
| `read_spec` | none | working copy with line numbers |
| `replace_in_spec` | `old_text`, `new_text` (`old_text` must occur exactly once) | `ok`, then the diagnostics after the edit, or an error if `old_text` wasn't found exactly once |
| `write_spec` | `text` | the diagnostics after the edit |
| `list_catalog` | optional `vendor`, `role`, `kind`, `query` | matching entries: id, name, kind, vendor, role |

Every edit runs `renderSpec` with the studio's catalogs (built-in plus user files, read fresh), so Claude sees exactly what the user would see. The tools are strict Zod schemas, and `eager_input_streaming` is on so a large `write_spec` streams as it's generated. `betaZodTool` validates the parsed input before `run` is called. No tool touches the file system. Saving stays with the user, which keeps prompt injection through spec text harmless.

### 4. The system prompt is stable and cached
The system prompt holds the role, the rules (edit only through tools, keep ids stable, prefer the smallest edit, report unresolved problems), and the full `docs/spec-format.md`. That doc is embedded at build time the same way the catalog is (`scripts/embed-docs.mjs` → a generated module). It ends in a `cache_control` breakpoint, so repeated turns read it from cache. The catalog isn't in the prompt: Claude asks `list_catalog`, which keeps the prompt stable when user catalogs change.

### 5. Streaming to the page over one response per turn
`POST /api/chat` takes `{ message, specText }` and answers with `text/event-stream` events:

| Event | Data |
|---|---|
| `text` | assistant text delta |
| `tool` | tool name and a short label, e.g. "Editing spec" |
| `spec` | the working copy after an edit that changed it |
| `done` | final stop reason |
| `error` | a plain-language message and a kind: `auth`, `rate_limit`, `network`, `refusal`, `step_limit`, `stopped` |

The remaining endpoints:
- `POST /api/chat/stop` aborts the turn with the runner's `AbortSignal`.
- `GET /api/chat` returns the conversation for display after a reload.
- `DELETE /api/chat` starts a new one.

One turn runs at a time. A second `POST` while a turn runs gets 409. All of these go through the existing Host check, and the `POST`s need `application/json`, as `PUT /api/spec` does.

### 6. The conversation is kept append-only on the server
The runner's message list, including thinking and tool blocks, lives in memory in the server and is only ever appended to. Opus 5.6 requires this: it rejects edited history. Display messages (user text, assistant text, tool labels) are kept alongside for `GET /api/chat`. A stopped turn appends the partial assistant message and a closing note, so the history stays valid. "New chat" replaces the list.

### 7. Chat edits enter the editor as one undo step
The page applies each `spec` event to CodeMirror as a transaction annotated with a per-turn user event. Consecutive transactions with the same annotation join into one history entry, so a single undo reverts the turn. The edits reach `StudioController.edit()` like typing, so redraws, the dirty marker and saving behave exactly as before. While a turn runs, the editor is set read-only (`EditorState.readOnly`). Disk-change events are held and replayed when the turn ends, which turns them into the existing reload-or-keep conflict, because the editor is dirty by then.

### 8. A chat controller mirrors the studio controller
`studio/chat-controller.ts` is DOM-free. It holds the display messages, the running state and the latest error. It parses the event stream, and it turns `spec` events into callbacks. On the server, `src/cli/chat.ts` takes a `ChatModel` dependency: by default the SDK runner, and in tests a scripted fake that issues tool calls. Both sides get unit tests without network access.

### 9. React + Tailwind, built by esbuild and the Tailwind CLI
`studio/` becomes React 19 function components:
- `App`, with a top bar (file name, unsaved marker, problem count, Spec toggle, Save)
- `Canvas`, the draw.io iframe
- `ChatPanel`, with messages, composer, Stop and New chat
- `SpecDrawer`, the CodeMirror editor in a `useCodeMirror` hook
- `ProblemsPopover`

State comes from the existing controllers through a small `useSyncExternalStore` adapter, so React adds no second source of truth. esbuild keeps bundling (`jsx: "automatic"`). `@tailwindcss/cli` builds `studio.css` from `studio/app.css` as a step in `bun run build`. The look: neutral surfaces, one accent colour, Inter or the system font, and `lucide-react` icons.
*Alternatives:* Vite would replace esbuild and add a dev server the studio doesn't use. A component kit such as shadcn/ui pulls in Radix and a generator. The handful of components here are simpler to own.

### 10. Boundary rules stay
`test/core-boundary.test.ts` keeps scanning `studio/`, with the allowlist extended to `react`, `react-dom`, `lucide-react` and `@codemirror/`. `@anthropic-ai/sdk` is used only in `src/cli/`, never in the core or the browser.

## Risks / Trade-offs

- [Chat quality varies: Claude may pick odd groupings or rename ids] → The rules in the prompt ask for minimal edits and stable ids. Every edit is validated, and one undo reverts a turn.
- [Cost per turn, since Opus with tool loops can use many tokens] → The cached system prompt, `medium` effort and the 12-step limit bound it. `ARCHSMITH_MODEL` lets cost-sensitive users pick a cheaper model.
- [The read-only editor during a turn can feel blocking] → Turns are short, and Stop is always available.
- [Conversation lost on restart] → Accepted, and documented. Persisting it is a later change, if wanted.
- [Bundle grows with React (about 150 KB) on top of elkjs] → It's served locally, so the effect is negligible.
- [`eager_input_streaming` skips server-side input checks] → `betaZodTool` validates inputs before `run`. Invalid inputs come back to Claude as a tool error.

## Migration Plan

Additive for users: `archsmith studio` keeps its command line, and without credentials only the chat is unavailable. The page is replaced in place. Rollback means reverting the change.
