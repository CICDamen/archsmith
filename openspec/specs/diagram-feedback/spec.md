# diagram-feedback Specification

## Purpose

Lets a studio user mark diagrams and chat turns as good or bad, keeps those ratings with what they rated as a local record, and turns that record into lessons the user approves.

## Requirements

### Requirement: Rate the current diagram
The studio SHALL let the user rate the diagram currently shown as good or bad from the top bar. The rating SHALL apply to the spec text in the editor, saved or not. While the spec has errors, rating SHALL rate the last diagram that rendered.

#### Scenario: Thumbs up
- **WHEN** the user clicks thumbs up on a valid diagram
- **THEN** a good rating is saved for that spec text and the studio confirms it briefly

#### Scenario: Rating an unsaved diagram
- **WHEN** the editor holds unsaved changes and the user rates the diagram
- **THEN** the rating stores the editor text, and the spec file on disk is unchanged

### Requirement: Details for a bad rating
A bad rating SHALL ask for optional details: a comment, any of the tags `layout`, `grouping`, `services`, `labels` and `flows`, and any nodes, groups or flows of the spec, picked from a list of their ids and labels. The user SHALL be able to skip the details and still save the rating.

#### Scenario: Bad rating with details
- **WHEN** the user clicks thumbs down, writes "the queue should sit between API and DB", tags `flows` and picks the `orders-queue` node
- **THEN** the saved rating holds that comment, the tag and the node id

#### Scenario: Skip details
- **WHEN** the user clicks thumbs down and closes the details without filling them in
- **THEN** a bad rating without comment, tags or elements is saved

### Requirement: Rate a chat turn
Every assistant reply in the chat SHALL offer thumbs up and down. A turn's rating SHALL store the user's message, the reply, and the spec text before and after the turn, even if the editor changed since or the turn was undone. A bad turn rating SHALL ask for the same optional details as a bad diagram rating.

#### Scenario: Rate an undone turn
- **WHEN** a turn moved a node, the user undid it, and then rated the turn as bad
- **THEN** the rating stores the spec before and after that turn, not the current editor text

#### Scenario: Turn that changed nothing
- **WHEN** the user rates a reply that answered a question without editing
- **THEN** the rating is saved with the same spec text before and after

### Requirement: Change a rating
Rating the same diagram text or the same turn again SHALL replace the earlier rating rather than add a second one. The control SHALL show the rating currently saved.

#### Scenario: Flip a turn rating
- **WHEN** the user rated a turn good and then clicks thumbs down on it
- **THEN** one bad rating exists for that turn and the reply shows thumbs down as selected

### Requirement: What a rating stores
Each saved rating SHALL hold an id, the time, good or bad, its subject (diagram or chat turn), the spec text, the `.drawio` document `archsmith render` produces for it, the ids of the catalog entries the spec uses, the spec file's name, the archsmith version, and for turns the model used. Optional details SHALL be stored only when given.

#### Scenario: Stored document matches the CLI
- **WHEN** a diagram rating has been saved
- **THEN** its stored `.drawio` document is byte-identical to `archsmith render` of the stored spec text with the same catalogs

### Requirement: Where feedback is stored
Feedback SHALL be written to the feedback directory: `.archsmith/` in the spec file's directory, or the directory given with `--feedback-dir`. The studio SHALL create the directory on the first rating and SHALL NOT write anywhere else for feedback. Ratings SHALL be kept across studio restarts.

#### Scenario: Default location
- **WHEN** a user rates a diagram in `archsmith studio diagrams/checkout.arch.yaml`
- **THEN** the rating is stored under `diagrams/.archsmith/`

#### Scenario: Shared store
- **WHEN** two studios for different specs both run with `--feedback-dir ~/arch-feedback`
- **THEN** both specs' ratings are stored under `~/arch-feedback` and each lists the other's

#### Scenario: Kept across restarts
- **WHEN** the user rates a diagram, stops the studio and starts it again with the same feedback directory
- **THEN** the rating is listed

### Requirement: Readable feedback format
The feedback directory SHALL hold one JSON record per line in `feedback.jsonl` and each rating's spec and `.drawio` snapshot as files named after the rating id, in a format the documentation describes, so other tools can read it without archsmith.

#### Scenario: Read by another tool
- **WHEN** a script reads `feedback.jsonl` line by line
- **THEN** every line parses as JSON and names the files holding its spec and `.drawio` snapshot

### Requirement: Feedback list
The studio SHALL show the saved feedback in the feedback directory, newest first, with each rating's time, good or bad, spec file name, comment and tags, and SHALL let the user open a rating's stored spec read-only and delete a rating with its snapshots.

#### Scenario: Delete a rating
- **WHEN** the user deletes a rating from the list
- **THEN** it disappears from the list and its record and snapshot files are removed from the feedback directory

### Requirement: Propose lessons from feedback
A "Learn from feedback" action SHALL ask Claude to propose short lessons from the ratings no earlier run has looked at, and SHALL show each proposal with the ratings it came from. It SHALL NOT change any lessons until the user accepts a proposal. With no new ratings it SHALL say so and make no model call.

#### Scenario: Lessons proposed
- **WHEN** three new bad ratings all comment that storage services are scattered, and the user clicks "Learn from feedback"
- **THEN** a proposed lesson such as "Put data stores in a Storage group" is shown with links to those three ratings, and the lessons file is unchanged

#### Scenario: Nothing new
- **WHEN** every rating has already been through "Learn from feedback"
- **THEN** the studio says there is no new feedback and no model call is made

#### Scenario: No credentials
- **WHEN** the user clicks "Learn from feedback" without Claude credentials
- **THEN** the studio shows the same setup help as the chat and no ratings are marked as seen

### Requirement: Approve lessons
The user SHALL be able to accept, edit then accept, or reject each proposed lesson. Accepted lessons SHALL be added to `lessons.md` in the feedback directory. Ratings a proposal came from SHALL count as seen once every proposal in the run is accepted or rejected.

#### Scenario: Edit then accept
- **WHEN** the user changes a proposal's wording and accepts it
- **THEN** `lessons.md` gains a line with the edited wording

#### Scenario: Reject all
- **WHEN** the user rejects every proposal of a run
- **THEN** `lessons.md` is unchanged and the run's ratings are not proposed from again

### Requirement: Edit lessons
The studio SHALL show the content of `lessons.md` and let the user edit and save it. Edits made to the file outside the studio SHALL be picked up for the next chat turn.

#### Scenario: Remove a lesson
- **WHEN** the user deletes a line in the lessons editor and saves
- **THEN** `lessons.md` no longer holds it and the next chat turn doesn't receive it

### Requirement: Feedback stays local
The feedback and lessons endpoints SHALL apply the studio server's local-only rules. Feedback SHALL leave the machine only when the user runs "Learn from feedback", which sends the new ratings' comments, tags and spec snapshots to Claude.

#### Scenario: Request from another host name
- **WHEN** a feedback request reaches the server with `Host: attacker.example:4321`
- **THEN** the server responds with status 403 and nothing is written
