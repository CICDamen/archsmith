import { createRoot } from "react-dom/client";
import { loadCatalog, parseSpec, renderSpec, specElements, type CatalogSource } from "../src/index.js";
import {
  createDiagram,
  decideLessons,
  deleteDiagram,
  deleteFeedback,
  diagramKey,
  feedbackSpec,
  fetchDiagrams,
  fetchSession,
  fetchSpec,
  fetchState,
  listFeedback,
  loadChat,
  loadLessons,
  proposeLessons,
  resetChat,
  saveFeedback,
  saveLessons,
  saveSpec,
  sendTurn,
  setChatModel,
  stopTurn,
  subscribe,
  type ServerState,
} from "./api.js";
import { App, type Studio } from "./components/App.js";
import { EmptyWorkspace } from "./components/EmptyWorkspace.js";
import { ChatController, type ChatState } from "./chat-controller.js";
import { SpecEditor } from "./codemirror.js";
import { StudioController, type StudioState } from "./controller.js";
import { DrawioEmbed } from "./drawio-embed.js";
import { EXAMPLE_SPEC } from "../src/spec/example.js";
import { FeedbackController, type FeedbackState } from "./feedback-controller.js";
import { Store } from "./store.js";
import { diagramAddress, requestedDiagram, startDiagram, type DiagramList } from "./workspace.js";

/** Catalog sources whose icon files come from the server, which read them from disk. */
function catalogSources(catalogs: ServerState["catalogs"]): CatalogSource[] {
  return catalogs.map((c) => ({
    text: c.text,
    name: c.name,
    readIcon: (path) => {
      const b64 = c.icons[path];
      if (b64 === undefined) return { error: "file not found" };
      return { data: Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)) };
    },
  }));
}

/** Creates a diagram and opens it; returns the reason when the name is refused. */
async function createAndOpen(name: string, go: (address: string) => void): Promise<string | null> {
  const result = await createDiagram(name);
  if (!result.ok) return result.error;
  go(diagramAddress(result.diagram.name));
  return null;
}

async function start(root: HTMLElement): Promise<void> {
  let list: DiagramList;
  let server;
  let diagram: string;
  let signIn = false;
  try {
    [list, { signIn }] = await Promise.all([fetchDiagrams(), fetchSession()]);
    const choice = startDiagram(requestedDiagram(location.search), list);
    if (choice.kind === "redirect") return location.replace(diagramAddress(choice.name));
    if (choice.kind === "empty") {
      document.title = "archsmith studio";
      // A diagram written into the empty workspace from outside opens on its own.
      subscribe({ spec: () => undefined, catalog: () => undefined, connection: () => undefined, diagrams: () => location.reload() });
      createRoot(root).render(<EmptyWorkspace onCreate={(name) => createAndOpen(name, (a) => location.assign(a))} />);
      return;
    }
    diagram = choice.name;
    server = await fetchState(diagram);
  } catch (e) {
    root.textContent = `Can't reach the studio server: ${(e as Error).message}. Start it with archsmith studio <spec>.`;
    return;
  }
  const specPath = server.spec.path;
  const diagramsStore = new Store<DiagramList>(list);
  // Set when the page navigates on purpose, after any unsaved edits were dealt with.
  let leaving = false;
  const go = (address: string) => {
    leaving = true;
    location.assign(address);
  };
  let catalogs = catalogSources(server.catalogs);
  document.title = `${specPath} · archsmith studio`;

  const studioStore = new Store<StudioState>({} as StudioState);
  const chatStore = new Store<ChatState>({ messages: [], running: false, stopping: false, models: [], model: "" });
  const connection = new Store<{ connected: boolean }>({ connected: true });

  let editor: SpecEditor | undefined;
  const controller = new StudioController({ text: server.spec.text, version: server.spec.version }, EXAMPLE_SPEC, {
    render: (text) => renderSpec(text, { catalogs, sourceName: specPath }),
    save: (text, baseVersion) => saveSpec(diagram, text, baseVersion),
    fetchSpec: () => fetchSpec(diagram),
    onChange: (state) => {
      editor?.sync(state);
      studioStore.set(state);
    },
  });
  editor = new SpecEditor(controller.state.text, specPath, {
    onEdit: (text) => controller.edit(text),
    onSave: () => void controller.save(),
  });
  studioStore.set(controller.state);

  const chat = new ChatController({
    sendTurn: (message, specText, model) => sendTurn(diagram, message, specText, model),
    stop: () => stopTurn(diagram),
    load: () => loadChat(diagram),
    setModel: setChatModel,
    reset: () => resetChat(diagram),
    getSpecText: () => controller.state.text,
    onTurnStart: () => {
      editor.beginTurn();
      controller.beginTurn();
    },
    onSpec: (text) => editor.chatEdit(text),
    onTurnEnd: () => {
      editor.endTurn();
      void controller.endTurn();
    },
    onChange: (state) => chatStore.set(state),
  });

  const feedbackStore = new Store<FeedbackState>({} as FeedbackState);
  const feedback = new FeedbackController({
    list: listFeedback,
    save: (target, rating, details) => saveFeedback(diagram, target, rating, details),
    remove: deleteFeedback,
    loadLessons,
    saveLessons,
    propose: proposeLessons,
    decide: decideLessons,
    diagramKey,
    onChange: (state) => feedbackStore.set(state),
  });
  feedbackStore.set(feedback.state);
  const elementsOf = (text: string) => {
    const catalog = loadCatalog(catalogs);
    if (!catalog.ok) return [];
    const spec = parseSpec(text, catalog.value, specPath);
    return spec.ok ? specElements(spec.value) : [];
  };

  const embed = new DrawioEmbed(() => document.querySelector<HTMLIFrameElement>("#preview")?.contentWindow);
  window.addEventListener("message", (e) => embed.handleMessage({ origin: e.origin, data: e.data }));
  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void controller.save();
    }
  });
  window.addEventListener("beforeunload", (e) => {
    if (controller.state.dirty && !leaving) e.preventDefault();
  });

  subscribe({
    spec: (name, version) => {
      if (name === diagram) void controller.diskChanged(version);
    },
    diagrams: () => {
      void fetchDiagrams().then((l) => diagramsStore.set(l), () => undefined);
    },
    catalog: () => {
      void fetchState(diagram).then((s) => {
        catalogs = catalogSources(s.catalogs);
        return controller.renderNow();
      });
    },
    connection: (connected) => connection.set({ connected }),
  });

  const studio: Studio = {
    specPath,
    diagram,
    signIn,
    diagramsStore,
    go,
    createDiagram: (name) => createAndOpen(name, go),
    deleteDiagram: async () => {
      try {
        await deleteDiagram(diagram);
      } catch (e) {
        return (e as Error).message;
      }
      go("/");
      return null;
    },
    controller,
    chat,
    feedback,
    editor,
    embed,
    studioStore,
    chatStore,
    feedbackStore,
    connection,
    loadSpec: feedbackSpec,
    elementsOf,
  };
  createRoot(root).render(<App studio={studio} />);
  void chat.restore().catch(() => undefined);
  void feedback.load();
  await controller.renderNow();
}

void start(document.getElementById("root")!);
