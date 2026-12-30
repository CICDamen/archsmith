import { history, undo, redo } from "@codemirror/commands";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, test } from "vitest";
import { diffChange, TurnRecorder } from "../studio/spec-editor.js";

function editor(doc: string) {
  let state = EditorState.create({ doc, extensions: [history()] });
  const dispatch = (spec: TransactionSpec | null) => {
    if (spec) state = state.update(spec).state;
  };
  const command = (cmd: typeof undo) => cmd({ state, dispatch: (tr) => (state = tr.state) });
  return { get state() { return state; }, dispatch, command };
}

describe("spec editor turn recording", () => {
  test("diffChange finds the smallest change", () => {
    expect(diffChange("abcdef", "abXYef")).toEqual({ from: 2, to: 4, insert: "XY" });
    expect(diffChange("aaa", "aaaa")).toEqual({ from: 3, to: 3, insert: "a" });
    expect(diffChange("same", "same")).toEqual({ from: 4, to: 4, insert: "" });
  });

  test("three spec updates in one turn are undone by a single undo", () => {
    const ed = editor("title: T\nnodes: {}\n");
    ed.dispatch({ changes: { from: 0, insert: "# typed\n" } });
    const before = ed.state.doc.toString();
    const turn = new TurnRecorder();
    turn.begin(ed.state);
    for (const text of [before + "a\n", before + "a\nb\n", "# typed\ntitle: New\nnodes: {}\na\nb\n"]) {
      ed.dispatch(turn.edit(ed.state, text));
      expect(ed.state.doc.toString()).toBe(text);
    }
    for (const spec of turn.end()) ed.dispatch(spec);
    const after = ed.state.doc.toString();
    expect(after).toBe("# typed\ntitle: New\nnodes: {}\na\nb\n");

    expect(ed.command(undo)).toBe(true);
    expect(ed.state.doc.toString()).toBe(before);
    expect(ed.command(redo)).toBe(true);
    expect(ed.state.doc.toString()).toBe(after);
    ed.command(undo);
    ed.command(undo);
    expect(ed.state.doc.toString()).toBe("title: T\nnodes: {}\n");
  });

  test("a turn without edits adds nothing to undo", () => {
    const ed = editor("a");
    const turn = new TurnRecorder();
    turn.begin(ed.state);
    expect(turn.edit(ed.state, "a")).toBeNull();
    expect(turn.end()).toEqual([]);
    expect(ed.command(undo)).toBe(false);
  });
});
