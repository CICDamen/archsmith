import { createRoot } from "react-dom/client";
import { loadCatalog, parseSpec, renderSpec, specElements, type CatalogSource } from "../src/index.js";
import {
  decideLessons,
  deleteFeedback,
  diagramKey,
  feedbackSpec,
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
import { ChatController, type ChatState } from "./chat-controller.js";
import { SpecEditor } from "./codemirror.js";
import { StudioController, type StudioState } from "./controller.js";
import { DrawioEmbed } from "./drawio-embed.js";
import { EXAMPLE_SPEC } from "../src/spec/example.js";
import { FeedbackController, type FeedbackState } from "./feedback-controller.js";
import { Store } from "./store.js";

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

async function start(root: HTMLElement): Promise<void> {
  let server;
  try {
    server = await fetchState();
  } catch (e) {
    root.textContent = `Can't reach the studio server: ${(e as Error).message}. Start it with archsmith studio <spec>.`;
    return;
  }
  const specPath = server.spec.path;
  let catalogs = catalogSources(server.catalogs);
  document.title = `${specPath} · archsmith studio`;

  const studioStore = new Store<StudioState>({} as StudioState);
  const chatStore = new Store<ChatState>({ messages: [], running: false, stopping: false, models: [], model: "" });
  const connection = new Store<{ connected: boolean }>({ connected: true });

  let editor: SpecEditor | undefined;
  const controller = new StudioController({ text: server.spec.text, version: server.spec.version }, EXAMPLE_SPEC, {
    render: (text) => renderSpec(text, { catalogs, sourceName: specPath }),
    save: saveSpec,
    fetchSpec,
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
    sendTurn,
    stop: stopTurn,
    load: loadChat,
    setModel: setChatModel,
    reset: resetChat,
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
    save: saveFeedback,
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
    if (controller.state.dirty) e.preventDefault();
  });

  subscribe({
    spec: (version) => void controller.diskChanged(version),
    catalog: () => {
      void fetchState().then((s) => {
        catalogs = catalogSources(s.catalogs);
        return controller.renderNow();
      });
    },
    connection: (connected) => connection.set({ connected }),
  });

  const studio: Studio = {
    specPath,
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
