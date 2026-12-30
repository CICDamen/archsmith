import { useState } from "react";
import type { ChatController, ChatState } from "../chat-controller.js";
import type { SpecEditor } from "../codemirror.js";
import type { StudioController, StudioState } from "../controller.js";
import type { DrawioEmbed } from "../drawio-embed.js";
import { useStore, type Store } from "../store.js";
import { Canvas } from "./Canvas.js";
import { ChatPanel } from "./ChatPanel.js";
import { Notices } from "./Notices.js";
import { SpecDrawer } from "./SpecDrawer.js";
import { TopBar } from "./TopBar.js";

export interface Studio {
  specPath: string;
  controller: StudioController;
  chat: ChatController;
  editor: SpecEditor;
  embed: DrawioEmbed;
  studioStore: Store<StudioState>;
  chatStore: Store<ChatState>;
  connection: Store<{ connected: boolean }>;
}

export function App({ studio }: { studio: Studio }) {
  const state = useStore(studio.studioStore);
  const chat = useStore(studio.chatStore);
  const { connected } = useStore(studio.connection);
  const [specOpen, setSpecOpen] = useState(false);

  const openAt = (line: number, column?: number) => {
    setSpecOpen(true);
    // Wait for the drawer to be visible before moving focus into it.
    requestAnimationFrame(() => studio.editor.goTo(line, column));
  };

  return (
    <div className="flex h-full flex-col">
      <TopBar
        specPath={studio.specPath}
        state={state}
        specOpen={specOpen}
        onToggleSpec={() => setSpecOpen((o) => !o)}
        onSave={() => void studio.controller.save()}
        onOpenAt={openAt}
      />
      <div className="relative h-0.5 overflow-hidden bg-rule" aria-hidden="true">
        {chat.running && <div className="scan-line absolute inset-y-0 left-0 w-1/4 bg-cobalt" />}
      </div>
      <Notices
        specPath={studio.specPath}
        state={state}
        connected={connected}
        onReload={() => void studio.controller.reloadFromDisk()}
        onKeep={() => studio.controller.keepMine()}
      />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <main className="relative min-h-0 min-w-0 flex-1">
          <Canvas embed={studio.embed} state={state} />
          <SpecDrawer open={specOpen} editor={studio.editor} specPath={studio.specPath} locked={state.turnRunning} onClose={() => setSpecOpen(false)} />
        </main>
        <ChatPanel chat={studio.chat} state={chat} />
      </div>
    </div>
  );
}
