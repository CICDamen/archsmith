import { createRoot } from "react-dom/client";
import { renderSpec } from "../src/index.js";
import { fetchSpec, fetchState, loadChat, resetChat, saveSpec, sendTurn, setChatModel, stopTurn, subscribe } from "./api.js";
import { App, type Studio } from "./components/App.js";
import { ChatController, type ChatState } from "./chat-controller.js";
import { SpecEditor } from "./codemirror.js";
import { StudioController, type StudioState } from "./controller.js";
import { DrawioEmbed } from "./drawio-embed.js";
import { EXAMPLE_SPEC } from "./example.js";
import { Store } from "./store.js";

async function start(root: HTMLElement): Promise<void> {
  let server;
  try {
    server = await fetchState();
  } catch (e) {
    root.textContent = `Can't reach the studio server: ${(e as Error).message}. Start it with archsmith studio <spec>.`;
    return;
  }
  const specPath = server.spec.path;
  let catalogs = server.catalogs;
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
        catalogs = s.catalogs;
        return controller.renderNow();
      });
    },
    connection: (connected) => connection.set({ connected }),
  });

  const studio: Studio = { specPath, controller, chat, editor, embed, studioStore, chatStore, connection };
  createRoot(root).render(<App studio={studio} />);
  void chat.restore().catch(() => undefined);
  await controller.renderNow();
}

void start(document.getElementById("root")!);
