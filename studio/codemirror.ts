// The spec editor: CodeMirror with YAML, inline problems, read-only during chat turns.
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { yaml } from "@codemirror/lang-yaml";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic as EditorDiagnostic } from "@codemirror/lint";
import { Compartment, EditorState, type Text } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "react";
import type { Diagnostic } from "../src/index.js";
import type { StudioState } from "./controller.js";
import { diffChange, TurnRecorder, turnReplay } from "./spec-editor.js";

export function offsetOf(doc: Text, line: number, column: number): number {
  const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
  return Math.min(l.from + Math.max(column - 1, 0), l.to);
}

/** Whether a diagnostic points at a line of the spec, rather than at a catalog file. */
export function isInSpec(d: Diagnostic, specPath: string): boolean {
  return d.line !== undefined && (d.source === undefined || d.source === specPath);
}

const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", backgroundColor: "transparent" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", lineHeight: "1.6" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "#9AA3AF" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#EEF2FB" },
  "&.cm-focused": { outline: "none" },
});

export class SpecEditor {
  readonly view: EditorView;
  private readonly readOnly = new Compartment();
  private readonly turn = new TurnRecorder();

  constructor(text: string, private readonly specPath: string, handlers: { onEdit(text: string): void; onSave(): void }) {
    this.view = new EditorView({
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          yaml(),
          syntaxHighlighting(defaultHighlightStyle),
          lintGutter(),
          theme,
          this.readOnly.of(EditorState.readOnly.of(false)),
          keymap.of([{ key: "Mod-s", preventDefault: true, run: () => (handlers.onSave(), true) }, ...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((tr) => tr.annotation(turnReplay))) handlers.onEdit(u.state.doc.toString());
          }),
        ],
      }),
    });
  }

  /** Brings the editor in line with the studio state: text from disk, problems, read-only. */
  sync(state: Readonly<StudioState>): void {
    const current = this.view.state.doc.toString();
    if (!this.turn.active && state.text !== current) this.view.dispatch({ changes: diffChange(current, state.text) });
    const doc = this.view.state.doc;
    const marks: EditorDiagnostic[] = state.diagnostics
      .filter((d) => isInSpec(d, this.specPath))
      .map((d) => {
        const from = offsetOf(doc, d.line!, d.column ?? 1);
        return { from, to: Math.max(from, doc.lineAt(from).to), severity: "error", message: d.path ? `${d.path}: ${d.message}` : d.message };
      });
    this.view.dispatch(setDiagnostics(this.view.state, marks));
    if (this.view.state.readOnly !== state.turnRunning) {
      this.view.dispatch({ effects: this.readOnly.reconfigure(EditorState.readOnly.of(state.turnRunning)) });
    }
  }

  beginTurn(): void {
    this.turn.begin(this.view.state);
  }

  chatEdit(text: string): void {
    const spec = this.turn.edit(this.view.state, text);
    if (spec) this.view.dispatch(spec);
  }

  endTurn(): void {
    for (const spec of this.turn.end()) this.view.dispatch(spec);
  }

  goTo(line: number, column = 1): void {
    const pos = offsetOf(this.view.state.doc, line, column);
    this.view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
    this.view.focus();
  }
}

/** Mounts the editor into the returned element; the editor outlives the element. */
export function useCodeMirror(editor: SpecEditor) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const parent = ref.current;
    if (!parent) return;
    parent.appendChild(editor.view.dom);
    editor.view.requestMeasure();
    return () => editor.view.dom.remove();
  }, [editor]);
  return ref;
}
