# studio-workspace Specification

## Purpose

Lets one studio serve a directory of spec files, so diagrams can be listed, opened, created and deleted from the page instead of starting a studio per file.

## Requirements

### Requirement: Diagrams in a workspace
Started with a directory, the studio SHALL treat every file directly in that directory whose name ends in `.arch.yaml` and does not start with a dot as a diagram. It SHALL list them on the page by file name and title, most recently changed first, and SHALL ignore other files and subdirectories.

#### Scenario: Listing diagrams
- **WHEN** the workspace holds `checkout.arch.yaml`, `data.arch.yaml`, `notes.md` and a folder `old/` with `a.arch.yaml`
- **THEN** the page lists `checkout.arch.yaml` and `data.arch.yaml` with their titles, and nothing else

#### Scenario: File added outside the studio
- **WHEN** another program writes `billing.arch.yaml` into the workspace
- **THEN** the list shows `billing.arch.yaml` without a page reload

### Requirement: Open a diagram
The page SHALL show one diagram at a time with the editor, preview, chat and saving behaviour of the single-file studio. The page address SHALL name the open diagram, so a reload or a shared link opens the same diagram. Without a diagram in the address, the page SHALL open the most recently changed diagram.

#### Scenario: Switch diagrams
- **WHEN** the user picks `data.arch.yaml` in the list while `checkout.arch.yaml` is open with no unsaved edits
- **THEN** the editor and preview show `data.arch.yaml` and the address names it

#### Scenario: Reload keeps the diagram
- **WHEN** the user reloads the page while `data.arch.yaml` is open
- **THEN** `data.arch.yaml` is open again

### Requirement: Unsaved edits when switching
Switching to another diagram, creating one or deleting the open one while the editor holds unsaved edits SHALL ask the user to discard them or stay. Staying SHALL keep the edits and the open diagram.

#### Scenario: Stay on unsaved edits
- **WHEN** the editor holds unsaved edits, the user picks another diagram and chooses to stay
- **THEN** the open diagram and its edits are unchanged

### Requirement: New diagram
The studio SHALL let the user create a diagram from a name. It SHALL turn the name into a file name in lowercase letters, digits and hyphens ending in `.arch.yaml`, write the example spec to that file at once, and open it. It SHALL refuse a name that yields no letters or digits, or a file that already exists.

#### Scenario: Create from a name
- **WHEN** the user creates a diagram named "Checkout flow"
- **THEN** `checkout-flow.arch.yaml` exists in the workspace with the example spec and is open

#### Scenario: Name taken
- **WHEN** the user creates "Checkout flow" and `checkout-flow.arch.yaml` already exists
- **THEN** the studio says the diagram exists, opens nothing new and changes no file

### Requirement: Delete a diagram
The studio SHALL let the user delete a diagram after confirming. Deleting SHALL remove its spec file and its chat, and SHALL keep its ratings in the feedback store. After deleting the open diagram, the page SHALL open the most recently changed remaining diagram.

#### Scenario: Delete the open diagram
- **WHEN** the user deletes the open diagram `old.arch.yaml` and confirms
- **THEN** `old.arch.yaml` no longer exists, the list no longer shows it, and another diagram is open

#### Scenario: Empty workspace
- **WHEN** the workspace holds no diagrams
- **THEN** the page offers to create the first diagram and shows no editor

### Requirement: Conversation per diagram
Each diagram SHALL have its own chat conversation. Switching diagrams SHALL show the conversation of the diagram opened, and a chat turn SHALL read and edit only the diagram it was started on. One chat turn SHALL run at a time across the whole workspace.

#### Scenario: Conversations stay apart
- **WHEN** the user chats about `checkout.arch.yaml`, switches to `data.arch.yaml` and back
- **THEN** `data.arch.yaml` shows its own conversation, and `checkout.arch.yaml` shows the earlier one

#### Scenario: Turn on another diagram
- **WHEN** a chat turn runs on `checkout.arch.yaml` and the user tries to send a message on `data.arch.yaml`
- **THEN** the studio says Claude is busy with `checkout.arch.yaml` and starts no turn

### Requirement: One feedback store per workspace
In workspace mode, ratings and lessons SHALL be kept in `.archsmith` inside the workspace directory, or in the directory given with `--feedback-dir`. Each rating SHALL name its diagram by file name. Every diagram's chat turns SHALL follow the workspace's lessons.

#### Scenario: Lessons apply to every diagram
- **WHEN** a lesson is accepted while `checkout.arch.yaml` is open, and the user then chats on `data.arch.yaml`
- **THEN** the turn on `data.arch.yaml` receives that lesson

#### Scenario: Ratings name their diagram
- **WHEN** the user rates `data.arch.yaml`
- **THEN** the rating's spec file is `data.arch.yaml` and the feedback list shows it

### Requirement: Workspace file boundary
In workspace mode the studio SHALL read and write only diagram files in the workspace directory and the feedback directory. It SHALL refuse any diagram name that is not a plain `.arch.yaml` file name in the workspace, such as one with a path separator or `..`.

#### Scenario: Path in a diagram name
- **WHEN** a request names the diagram `../secrets.arch.yaml`
- **THEN** the server responds with status 404 and reads or writes no file
