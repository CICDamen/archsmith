// How chat edits enter the spec editor: live, and as a single undo step per turn.
import { Annotation, ChangeSet, EditorState, Transaction, type TransactionSpec } from "@codemirror/state";

/** Marks transactions that replay a turn into history, so they aren't reported as new edits. */
export const turnReplay = Annotation.define<boolean>();

/** The smallest single change that turns `from` into `to`. */
export function diffChange(from: string, to: string): { from: number; to: number; insert: string } {
  let start = 0;
  const max = Math.min(from.length, to.length);
  while (start < max && from.charCodeAt(start) === to.charCodeAt(start)) start++;
  let end = 0;
  while (end < max - start && from.charCodeAt(from.length - 1 - end) === to.charCodeAt(to.length - 1 - end)) end++;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

/**
 * Records one chat turn's edits. Each edit is applied live but kept out of the
 * undo history; when the turn ends they are replayed as one history entry.
 */
export class TurnRecorder {
  private start: EditorState["doc"] | null = null;
  private changes: ChangeSet | null = null;

  begin(state: EditorState): void {
    this.start = state.doc;
    this.changes = ChangeSet.empty(state.doc.length);
  }

  get active(): boolean {
    return this.start !== null;
  }

  /** The transaction that shows `text` now, or null if nothing changes. */
  edit(state: EditorState, text: string): TransactionSpec | null {
    const current = state.doc.toString();
    if (current === text) return null;
    const change = ChangeSet.of(diffChange(current, text), state.doc.length);
    if (this.changes) this.changes = this.changes.compose(change);
    return { changes: change, annotations: [Transaction.addToHistory.of(false), Transaction.userEvent.of("input.chat")] };
  }

  /** The transactions that turn the recorded edits into one undo step. Dispatch them in order. */
  end(): TransactionSpec[] {
    const { start, changes } = this;
    this.start = null;
    this.changes = null;
    if (!start || !changes || changes.empty) return [];
    return [
      { changes: changes.invert(start), annotations: [Transaction.addToHistory.of(false), turnReplay.of(true)] },
      { changes, annotations: [Transaction.userEvent.of("input.chat"), turnReplay.of(true)] },
    ];
  }
}
