# Spec Delta

## ADDED Requirements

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
