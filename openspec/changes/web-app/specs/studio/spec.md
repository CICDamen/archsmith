# Spec Delta

## MODIFIED Requirements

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
