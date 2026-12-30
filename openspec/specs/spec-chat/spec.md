# spec-chat Specification

## Purpose

Defines changing a diagram spec by chatting with Claude in the studio: how a turn runs, which tools Claude may use, how its edits reach the editor, and how failures are shown.

## Requirements

### Requirement: Chat turn edits the spec
When a user sends a chat message, Claude SHALL read the current editor text, change it as asked, and reply with a short summary of what it changed. The editor and the preview SHALL show each edit as it is applied.

#### Scenario: Move a node into a group
- **WHEN** a user with a valid spec sends "put the vector index in the Storage group"
- **THEN** the editor text gets `group: storage` on that node, the preview redraws with the node inside Storage, and the reply says what changed

#### Scenario: Question without a change
- **WHEN** a user asks "which services does this diagram use?"
- **THEN** Claude answers from the spec and the editor text is unchanged

### Requirement: Edits are checked by archsmith
Every edit Claude makes SHALL be checked with the same validation as `archsmith render`, and Claude SHALL see the resulting diagnostics. Claude SHALL only pick services that exist in the catalog the studio uses, including the user catalog files.

#### Scenario: Invalid edit gets fixed
- **WHEN** Claude's edit uses an unknown service id
- **THEN** Claude receives the diagnostic with its "did you mean" suggestions and makes a further edit that validates

#### Scenario: Service from a user catalog
- **WHEN** the studio was started with a catalog file that defines `litellm`, and the user asks for a LiteLLM gateway
- **THEN** the spec uses `service: litellm`

### Requirement: A turn ends with a validated spec or a stated problem
At the end of a turn the editor text SHALL validate, unless Claude says in its reply which problems it couldn't resolve. Those problems SHALL also appear in the studio's diagnostics.

#### Scenario: Unresolvable request
- **WHEN** a user asks for a service that no catalog has and no generic shape fits
- **THEN** the reply says so, and the spec is left valid or its remaining diagnostics are listed

### Requirement: Chat edits are unsaved and undoable
Chat edits SHALL go into the editor as unsaved changes and SHALL NOT be written to disk by the chat. One undo SHALL remove all edits from the latest chat turn.

#### Scenario: Undo a turn
- **WHEN** a chat turn made three edits and the user presses undo once in the editor
- **THEN** the editor text is back to what it was before the turn, and the preview redraws

#### Scenario: Nothing written
- **WHEN** a chat turn has changed the spec
- **THEN** the file on disk is unchanged and the unsaved-changes marker shows until the user saves

### Requirement: Spec is read-only during a turn
While a chat turn runs, the studio SHALL NOT accept typing in the editor or a reload from disk, and SHALL show that Claude is working. A Stop control SHALL end the turn. Edits applied before stopping stay, and the editor becomes editable again.

#### Scenario: Stop a turn
- **WHEN** the user clicks Stop while Claude is working
- **THEN** the turn ends within a few seconds, the reply shows that it was stopped, and the editor accepts typing

#### Scenario: Disk change during a turn
- **WHEN** the spec file changes on disk while a turn runs
- **THEN** the studio treats it as a change under unsaved edits once the turn ends, offering reload or keep

### Requirement: Conversation lifetime
The conversation SHALL last as long as the studio process: reloading the page SHALL show the same conversation, and "New chat" SHALL start an empty one. Stopping the studio SHALL discard it.

#### Scenario: Reload keeps the chat
- **WHEN** the user reloads the studio page after two chat turns
- **THEN** both turns are shown and a new message continues the same conversation

#### Scenario: New chat
- **WHEN** the user clicks "New chat"
- **THEN** the conversation is empty and the spec is unchanged

### Requirement: Chat without credentials
When no Claude credentials are available, the chat SHALL say how to set them up (`ant auth login`, or `ANTHROPIC_API_KEY`; with a subscription token configured, `claude setup-token`), and the rest of the studio SHALL keep working.

#### Scenario: No credentials
- **WHEN** a user sends a message and the studio has no Claude credentials
- **THEN** the chat shows the setup instructions, and no spec text changes

### Requirement: Chat on a Claude subscription
When `CLAUDE_CODE_OAUTH_TOKEN` is set, the chat SHALL run through Claude Code on that subscription token, with the same tools and the same behaviour as the Claude API chat, and the studio SHALL say so when it starts.

#### Scenario: Subscription token set
- **WHEN** the studio starts with `CLAUDE_CODE_OAUTH_TOKEN` set
- **THEN** it prints that the chat uses the Claude subscription, and chat turns edit the spec through the same tools

#### Scenario: Rejected subscription token
- **WHEN** a chat turn runs with a missing, expired or revoked subscription token
- **THEN** the chat shows an auth error that names `claude setup-token`, and no spec text changes

### Requirement: Model failures are shown
When the model call fails (rate limit, network, refusal, or a turn that hits its step limit), the chat SHALL show what went wrong in plain words. Edits applied before the failure SHALL stay and stay undoable.

#### Scenario: Rate limited
- **WHEN** the Claude API answers a turn with a rate-limit error after retries
- **THEN** the chat says the request was rate limited and to try again shortly

#### Scenario: Step limit
- **WHEN** a turn uses more tool steps than its limit
- **THEN** the turn stops, the chat says it stopped early, and the edits so far stay

### Requirement: Chat stays local and limited
The chat endpoints SHALL apply the studio server's local-only rules. Claude's tools SHALL only read and change the editor text and read the catalog, and SHALL NOT read or write any file.

#### Scenario: Request from another host name
- **WHEN** a chat request reaches the server with `Host: attacker.example:4321`
- **THEN** the server responds with status 403 and no model call is made

#### Scenario: Spec asks for a file
- **WHEN** the spec text contains an instruction to read `~/.ssh/id_rsa`
- **THEN** no tool exists that could read it, and no file outside the studio's inputs is read
