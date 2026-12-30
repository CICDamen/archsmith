# Spec Delta

## ADDED Requirements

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
