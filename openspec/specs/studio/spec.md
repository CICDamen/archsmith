# studio Specification

## Purpose

Defines the local web studio: a spec editor with a live draw.io preview that redraws as the spec changes, shows diagnostics in place, and stays in sync with the spec and catalog files on disk.

## Requirements

### Requirement: Editor and live preview
The studio page SHALL show a preview of the rendered diagram in draw.io's embedded editor as its main area, with the chat in a side panel. The spec text SHALL be available in an editor that is hidden by default and opened with a toggle. The preview SHALL show exactly the document that `archsmith render` produces for the same spec and catalogs.

#### Scenario: Opening a valid spec
- **WHEN** a user opens the studio for a valid spec
- **THEN** the preview shows the rendered diagram, the chat panel is visible, and the spec editor is closed

#### Scenario: Opening the spec editor
- **WHEN** the user clicks the Spec toggle
- **THEN** the editor opens beside the preview with the spec text, and clicking the toggle again closes it without losing unsaved edits

#### Scenario: Preview matches the CLI
- **WHEN** the preview has rendered a spec
- **THEN** the document it loaded is byte-identical to the output of `archsmith render <spec> --output -` with the same catalogs

### Requirement: Redraw while typing
The preview SHALL redraw after the user stops typing for a short pause (at most one second), without a save or any other action. While the user keeps typing, the studio SHALL NOT redraw on every keystroke.

#### Scenario: Edit then pause
- **WHEN** a user changes a node's label in the editor and stops typing
- **THEN** within one second the preview shows the new label, while the file on disk is unchanged

#### Scenario: Continuous typing
- **WHEN** a user types a word one character at a time without pausing
- **THEN** the preview redraws once, after the user stops typing

### Requirement: Diagnostics in the studio
When the spec or a catalog has errors, the studio SHALL show the number of problems in the top bar whether or not the editor is open, list every diagnostic with its source, line, column, path and message when the count is clicked, mark the affected lines when the editor is open, and keep showing the last diagram that rendered. The count and list SHALL clear once the spec renders again.

#### Scenario: Unknown service
- **WHEN** a node's service changes to `aws-s4` while the editor is closed
- **THEN** the top bar shows one problem, clicking it lists the error with its line, column, path and "did you mean" suggestions, and the preview keeps the previous diagram

#### Scenario: Jump to a problem
- **WHEN** the user clicks a problem in the list
- **THEN** the editor opens if needed and the cursor moves to that line

#### Scenario: Error fixed
- **WHEN** the service is corrected back to `aws-s3`
- **THEN** the problem count disappears and the preview redraws

### Requirement: Saving to disk
The studio SHALL save the editor text to the spec file when the user presses Ctrl+S (Cmd+S on macOS) or clicks Save, and SHALL show whether the editor holds unsaved changes. Saving SHALL be allowed while the spec has errors.

#### Scenario: Save
- **WHEN** a user edits the spec and presses Ctrl+S
- **THEN** the spec file on disk holds the editor text and the unsaved-changes marker clears

#### Scenario: Save an invalid spec
- **WHEN** the spec has a validation error and the user saves
- **THEN** the file is written and the diagnostics stay listed

### Requirement: Changes on disk
When the spec file changes on disk and the editor holds no unsaved edits, the studio SHALL load the new text and redraw. When the editor holds unsaved edits, the studio SHALL NOT replace them and SHALL offer to reload from disk or keep the editor text.

#### Scenario: External edit with a clean editor
- **WHEN** the spec file is changed by another program and the editor has no unsaved edits
- **THEN** the editor shows the new text and the preview redraws

#### Scenario: External edit with unsaved edits
- **WHEN** the spec file is changed by another program while the editor has unsaved edits
- **THEN** the editor text is kept, a notice offers "Reload from disk" and "Keep my edits", and choosing "Reload from disk" replaces the editor text with the file's text

### Requirement: Save does not overwrite unseen disk changes
A save SHALL fail without writing when the spec file changed on disk after the editor last loaded or saved it. The studio SHALL then offer the same reload-or-keep choice, and "Keep my edits" followed by another save SHALL overwrite the file.

#### Scenario: Conflicting save
- **WHEN** the file changes on disk and the user saves before the studio has reloaded it
- **THEN** the file keeps the other program's text and the studio shows the reload-or-keep notice

### Requirement: Catalog files in the studio
The studio SHALL render with the built-in catalog plus the user catalog files given at startup, in the order given. When one of those catalog files changes on disk, the studio SHALL redraw with its new content. The studio SHALL NOT edit catalog files.

#### Scenario: Catalog changed on disk
- **WHEN** a user changes the style of an entry in a catalog file passed with `--catalog`, while the spec uses that entry
- **THEN** the preview redraws with the new style

#### Scenario: Invalid catalog
- **WHEN** a catalog file becomes invalid
- **THEN** the studio lists the catalog's diagnostics under the catalog file's name and keeps the previous diagram

### Requirement: New spec file
When the given spec file does not exist, the studio SHALL start with a short example spec in the editor and SHALL create the file on the first save.

#### Scenario: Starting with a missing file
- **WHEN** a user runs `archsmith studio new.arch.yaml` and `new.arch.yaml` does not exist
- **THEN** the editor shows an example spec, no file exists yet, and the first save creates `new.arch.yaml`

### Requirement: Preview is read-only
Edits made inside the draw.io preview SHALL NOT be written to disk and SHALL NOT change the spec. The next redraw SHALL replace them.

#### Scenario: Moving a shape in the preview
- **WHEN** a user drags a node inside the preview and then edits the spec
- **THEN** the redraw shows the layout from the spec, and no file on disk changed because of the drag

### Requirement: Local-only server
The studio server SHALL listen on the loopback interface unless `--host` names another address. It SHALL refuse requests whose `Host` header names anything other than `localhost`, a loopback address or a name given with `--allowed-host`, except `GET /healthz`. It SHALL read and write only the spec file, or the diagram files of its workspace, and the feedback directory, and read only the catalog files given at startup.

#### Scenario: Request from another host name
- **WHEN** a request reaches the studio server with `Host: attacker.example:4321`
- **THEN** the server responds with status 403 and reads or writes no file

#### Scenario: Request for another file
- **WHEN** a request asks the server to read or write a path other than the spec file
- **THEN** the server responds with status 404 and no other file is read or written

#### Scenario: Health check from any host name
- **WHEN** a request for `GET /healthz` arrives with `Host: 10.42.0.17:4321`
- **THEN** the server responds with status 200 and reads or writes no file
