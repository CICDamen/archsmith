// Connects the studio controller, the CodeMirror editor and the draw.io preview to the page.
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { yaml } from "@codemirror/lang-yaml";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic as EditorDiagnostic } from "@codemirror/lint";
import { EditorState, type Text } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { formatDiagnostic, renderSpec, type Diagnostic } from "../src/index.js";
import { fetchSpec, fetchState, saveSpec, subscribe, type ServerState } from "./api.js";
import { StudioController, type StudioState } from "./controller.js";
import { DRAWIO_URL, DrawioEmbed } from "./drawio-embed.js";
import { EXAMPLE_SPEC } from "./example.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const ui = {
  file: $("file"),
  dirty: $("dirty"),
  status: $("status"),
  save: $<HTMLButtonElement>("save"),
  notice: $("notice"),
  noticeText: $("notice-text"),
  reload: $<HTMLButtonElement>("reload"),
  keep: $<HTMLButtonElement>("keep"),
  editor: $("editor"),
  problems: $("problems"),
  problemsTitle: $("problems-title"),
  problemList: $("problem-list"),
  preview: $<HTMLIFrameElement>("preview"),
};

function setStatus(text: string, error = false): void {
  ui.status.textContent = text;
  ui.status.classList.toggle("error", error);
}

/** Maps a 1-based line and column to a document offset, clamped to the document. */
function offsetOf(doc: Text, line: number, column: number): number {
  const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
  return Math.min(l.from + Math.max(column - 1, 0), l.to);
}

async function start(): Promise<void> {
  let server: ServerState;
  try {
    server = await fetchState();
  } catch (e) {
    setStatus(`Cannot reach the studio server: ${(e as Error).message}`, true);
    return;
  }
  const specPath = server.spec.path;
  let catalogs = server.catalogs;
  ui.file.textContent = specPath;
  document.title = `${specPath} · archsmith studio`;

  const embed = new DrawioEmbed(() => ui.preview.contentWindow);
  window.addEventListener("message", (e) => embed.handleMessage({ origin: e.origin, data: e.data }));
  ui.preview.src = DRAWIO_URL;

  let view: EditorView;
  let shownXml: string | null = null;

  const controller = new StudioController({ text: server.spec.text, version: server.spec.version }, EXAMPLE_SPEC, {
    render: (text) => renderSpec(text, { catalogs, sourceName: specPath }),
    save: saveSpec,
    fetchSpec,
    onChange: (state) => update(state),
  });

  function isInSpec(d: Diagnostic): boolean {
    return d.line !== undefined && (d.source === undefined || d.source === specPath);
  }

  function update(state: Readonly<StudioState>): void {
    if (!view) return;
    const current = view.state.doc.toString();
    if (state.text !== current) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: state.text } });
    }

    const marks: EditorDiagnostic[] = state.diagnostics.filter(isInSpec).map((d) => {
      const from = offsetOf(view.state.doc, d.line!, d.column ?? 1);
      const lineEnd = view.state.doc.lineAt(from).to;
      return { from, to: Math.max(from, lineEnd), severity: "error", message: d.path ? `${d.path}: ${d.message}` : d.message };
    });
    view.dispatch(setDiagnostics(view.state, marks));

    ui.problems.hidden = state.diagnostics.length === 0;
    ui.problemsTitle.textContent = `Problems (${state.diagnostics.length})`;
    ui.problemList.replaceChildren(
      ...state.diagnostics.map((d) => {
        const li = document.createElement("li");
        li.textContent = formatDiagnostic(d);
        if (isInSpec(d)) {
          li.title = "Go to this line";
          li.addEventListener("click", () => {
            const pos = offsetOf(view.state.doc, d.line!, d.column ?? 1);
            view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
            view.focus();
          });
        }
        return li;
      }),
    );

    if (state.xml !== null && state.xml !== shownXml) {
      shownXml = state.xml;
      embed.show(state.xml);
    }

    ui.dirty.hidden = !state.dirty;
    ui.save.disabled = state.saving;
    ui.notice.hidden = state.conflict === null;
    if (state.conflict) {
      ui.noticeText.textContent =
        state.conflict.version === "missing"
          ? `${specPath} was deleted on disk while you had unsaved edits.`
          : `${specPath} changed on disk while you had unsaved edits.`;
    }
    if (state.error) setStatus(state.error, true);
    else if (state.saving) setStatus("Saving…");
    else if (state.diagnostics.length > 0) setStatus("Spec has problems; showing the last diagram that rendered", true);
    else setStatus(state.xml === null ? "Rendering…" : "Up to date");
  }

  view = new EditorView({
    parent: ui.editor,
    state: EditorState.create({
      doc: controller.state.text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        yaml(),
        syntaxHighlighting(defaultHighlightStyle),
        lintGutter(),
        keymap.of([
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              void controller.save();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) controller.edit(u.state.doc.toString());
        }),
      ],
    }),
  });

  ui.save.addEventListener("click", () => void controller.save());
  ui.reload.addEventListener("click", () => void controller.reloadFromDisk());
  ui.keep.addEventListener("click", () => controller.keepMine());
  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void controller.save();
    }
  });
  window.addEventListener("beforeunload", (e) => {
    if (controller.state.dirty) e.preventDefault();
  });

  subscribe({
    spec: (version) => void controller.diskChanged(version),
    catalog: () => {
      void fetchState().then((s) => {
        catalogs = s.catalogs;
        return controller.renderNow();
      });
    },
    connection: (connected) => {
      if (!connected) setStatus("Lost the connection to the studio server; is `archsmith studio` still running?", true);
    },
  });

  update(controller.state);
  await controller.renderNow();
  view.focus();
}

void start();
