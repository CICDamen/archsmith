# Proposal

## Why

The studio proves the loop (spec in, live drawing out), but it still asks people to write YAML. The goal is to describe the change in plain words ("put the vector index inside the Storage group", "add a fallback flow to Bedrock") and see the drawing update. The studio is also becoming archsmith's main app, so its look should match: the drawing at the centre, with the YAML out of the way.

## What Changes

- Add a **chat panel** to the studio. A message describes a change. Claude reads the spec, edits it with tools that check every edit with archsmith's own validation, and replies with what it did. The drawing redraws as edits land.
- Chat edits go into the editor as **unsaved changes**. Saving stays the user's action, and one undo removes a whole chat turn's edits.
- While Claude works on a turn, the spec is **read-only** in the studio, and a Stop button ends the turn.
- The conversation lasts as long as the studio process. Reloading the page keeps it, and "New chat" starts over.
- **Redesign the page** around the drawing. The draw.io canvas fills the page, the chat sits in a side panel, and the YAML editor is **hidden behind a toggle**. Problems show as a count in the top bar, which opens the list, and as markers in the editor when it's open.
- Rebuild the page in **React and Tailwind**, keeping the existing tested state logic (rendering, saving, conflicts, file watching) unchanged.

Out of scope: starting a drawing from a library drawing (it needs `shape-library` and `drawio-import` first), conversations saved across studio restarts, chat models other than Claude, and hosting the app for other people.

## Capabilities

### New Capabilities
- `spec-chat`: changing a spec by chatting. Covers turns, the tools Claude may use and their limits, how edits reach the editor, stopping a turn, conversation lifetime, and what happens without credentials or when the model fails.

### Modified Capabilities
- `studio`: the page layout becomes canvas-first with the YAML editor hidden by default, so the requirements for the editor and preview, and for showing diagnostics, change.

## Impact

- The studio server gains chat endpoints and calls the Claude API through `@anthropic-ai/sdk`. It needs credentials (`ant auth login`, or `ANTHROPIC_API_KEY`) for the chat only. Everything else works without them.
- New runtime dependency: `@anthropic-ai/sdk` (plus `zod` for tool schemas, already a dependency). New dev dependencies: `react`, `react-dom`, `tailwindcss` and its CLI, `lucide-react` for icons.
- Chat messages, the spec text and the catalog entries Claude looks up are sent to Anthropic's API. The default model keeps request data for 30 days (see design.md).
- `studio/` is rebuilt as React components. `controller.ts`, `drawio-embed.ts` and their tests stay as they are.
