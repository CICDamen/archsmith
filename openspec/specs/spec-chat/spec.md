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

### Requirement: Choose the chat model
The chat panel SHALL offer a menu of models: Claude Opus 5.6, Claude Sonnet 5.6, Claude Haiku 5.5 and Claude Fable 5.2, each with a one-line note on when to use it. The chosen model SHALL run every chat turn that starts after the choice, on either chat backend.

#### Scenario: Switch to Haiku
- **WHEN** the user picks Claude Haiku 5.5 and sends "rename Public API to Edge API"
- **THEN** that turn runs on Claude Haiku 5.5 and edits the label

#### Scenario: Subscription backend
- **WHEN** the studio runs with `CLAUDE_CODE_OAUTH_TOKEN` set and the user picks Claude Sonnet 5.6
- **THEN** the next turn runs through Claude Code on Claude Sonnet 5.6

### Requirement: Switching keeps the conversation
Changing the model SHALL NOT clear the conversation. The next turn SHALL see the earlier turns, whichever model wrote them.

#### Scenario: Follow-up after a switch
- **WHEN** a turn on Opus 5.6 added a cache node, the user switches to Sonnet 5.6 and asks "move the node you just added into Storage"
- **THEN** the Sonnet turn moves the cache node into the Storage group

### Requirement: Model choice lifetime
The menu SHALL start on the model set by `ARCHSMITH_MODEL`, or on Claude Opus 5.6 when it is unset. A value not in the list SHALL appear in the menu under its id. The choice SHALL last as long as the studio process, survive a page reload, and stay when "New chat" starts a new conversation.

#### Scenario: Reload keeps the choice
- **WHEN** the user picks Claude Fable 5.2 and reloads the page
- **THEN** the menu shows Claude Fable 5.2 and the next turn runs on it

#### Scenario: Custom model from the environment
- **WHEN** the studio starts with `ARCHSMITH_MODEL=claude-opus-5-5`
- **THEN** the menu shows `claude-opus-5-5` as selected, along with the four listed models

### Requirement: No switching during a turn
While a chat turn runs, the model menu SHALL be disabled. The server SHALL refuse a turn that names a model outside the menu's list and SHALL NOT call any model for it.

#### Scenario: Menu during a turn
- **WHEN** a turn is running
- **THEN** the model menu can't be opened, and it is enabled again when the turn ends

#### Scenario: Unknown model in a request
- **WHEN** a chat request names the model `gpt-4`
- **THEN** the server responds with status 400 and no model call is made

### Requirement: Replies show their model
Each assistant reply SHALL show the name of the model that wrote it, including after a reload.

#### Scenario: Mixed conversation
- **WHEN** one turn ran on Opus 5.6 and the next on Haiku 5.5
- **THEN** the first reply is labelled Claude Opus 5.6 and the second Claude Haiku 5.5

### Requirement: Unavailable model
When the chosen model can't be used, for example because the account has zero data retention or the subscription doesn't include it, the chat SHALL say so, naming the model and suggesting another, and the spec text SHALL be unchanged.

#### Scenario: Zero data retention
- **WHEN** the user picks Claude Fable 5.2 and the Claude API rejects it because of the organization's data retention setting
- **THEN** the chat says Claude Fable 5.2 isn't available for this account, suggests another model, and no spec text changes

### Requirement: Claude searches every icon
The chat SHALL offer Claude a `find_service` tool that searches every catalog layer, including the vendor icon packs, by words, with optional vendor and kind filters, and returns at most 15 entries. Claude SHALL look a service up before using it, and SHALL prefer a specific vendor icon over a generic shape.

#### Scenario: Service only in a pack
- **WHEN** a user asks to add an ElastiCache cache to an AWS diagram
- **THEN** Claude finds `aws-elasticache` with `find_service` and the spec uses it

### Requirement: Missing services are named
When no catalog entry fits a requested service, Claude SHALL use a generic entry, say in its reply which service is missing, and suggest a catalog entry the user could add, with an `icon` file for a logo.

#### Scenario: Third-party product
- **WHEN** a user asks for a Snowflake warehouse and no catalog defines one
- **THEN** the spec uses a generic database, and the reply names Snowflake as missing and shows a catalog entry with `vendor: snowflake` and an `icon` path

### Requirement: Chat follows lessons
Every chat turn SHALL give Claude the content of `lessons.md` in the feedback directory as it is when the turn starts, as rules for editing the spec. A user's explicit request in the turn SHALL take precedence over a lesson. Without a lessons file, turns SHALL run as before.

#### Scenario: Lesson applied
- **WHEN** `lessons.md` says "Put data stores in a Storage group" and the user asks to add a Postgres database
- **THEN** the new node is placed in the Storage group, creating the group if needed

#### Scenario: Request overrides a lesson
- **WHEN** the same lesson exists and the user asks to put the database outside any group
- **THEN** the node is added without a group

#### Scenario: Lessons changed mid-conversation
- **WHEN** the user accepts a new lesson between two turns of one conversation
- **THEN** the second turn follows it, and the earlier conversation continues without error

### Requirement: Retry a turn with feedback
When the latest turn gets a bad rating with a comment, the chat SHALL offer to send that comment as the next message. Sending it SHALL start a normal turn, and the message SHALL say it is feedback on the previous turn.

#### Scenario: Retry with comment
- **WHEN** the user rates the latest turn bad with "you renamed the api node, keep the id" and clicks Retry
- **THEN** a new turn starts with that comment as its message, and Claude edits the spec to address it

#### Scenario: Older turn
- **WHEN** the user rates an earlier turn bad with a comment
- **THEN** no retry is offered, and the rating is saved
