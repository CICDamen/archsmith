import { MessagesSquare, Workflow } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { SpecElement } from "../../src/index.js";
import type { ChatController, ChatState } from "../chat-controller.js";
import type { SpecEditor } from "../codemirror.js";
import type { StudioController, StudioState } from "../controller.js";
import type { DrawioEmbed } from "../drawio-embed.js";
import type { FeedbackController, FeedbackRecord, FeedbackState, Rating, RatingDetails, RatingTarget } from "../feedback-controller.js";
import { useStore, type Store } from "../store.js";
import type { DiagramList } from "../workspace.js";
import { Canvas } from "./Canvas.js";
import { DiagramMenu } from "./DiagramMenu.js";
import { ChatPanel } from "./ChatPanel.js";
import { FeedbackDialog } from "./FeedbackDialog.js";
import { FeedbackPanel } from "./FeedbackPanel.js";
import { Notices } from "./Notices.js";
import { SpecDrawer } from "./SpecDrawer.js";
import { TopBar } from "./TopBar.js";

export interface Studio {
  specPath: string;
  /** The open diagram's file name. */
  diagram: string;
  /** True when the studio asks for a sign-in. */
  signIn: boolean;
  diagramsStore: Store<DiagramList>;
  /** Leaves for another address without the unsaved-changes prompt; callers ask first. */
  go(address: string): void;
  /** Creates a diagram and opens it; returns the reason when the name is refused. */
  createDiagram(name: string): Promise<string | null>;
  /** Deletes the open diagram and opens the next; returns the reason when it can't. */
  deleteDiagram(): Promise<string | null>;
  controller: StudioController;
  chat: ChatController;
  feedback: FeedbackController;
  editor: SpecEditor;
  embed: DrawioEmbed;
  studioStore: Store<StudioState>;
  chatStore: Store<ChatState>;
  feedbackStore: Store<FeedbackState>;
  connection: Store<{ connected: boolean }>;
  /** A rating's stored spec text, or the text before its turn. */
  loadSpec(id: string, which?: "spec" | "before"): Promise<string | undefined>;
  /** The nodes, groups and flows of a spec text, with the studio's catalogs; empty when it doesn't parse. */
  elementsOf(specText: string): SpecElement[];
}

/** The bad rating whose details the dialog asks for. */
interface Details {
  target: RatingTarget;
  record: FeedbackRecord;
  subject: string;
  elements: SpecElement[] | undefined;
  saving: boolean;
  error: string | null;
}

export function App({ studio }: { studio: Studio }) {
  const state = useStore(studio.studioStore);
  const chat = useStore(studio.chatStore);
  const feedback = useStore(studio.feedbackStore);
  const { connected } = useStore(studio.connection);
  const diagrams = useStore(studio.diagramsStore);
  const [specOpen, setSpecOpen] = useState(false);
  /** Which pane a phone shows; wider screens show both side by side. */
  const [pane, setPane] = useState<"diagram" | "chat">("diagram");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [details, setDetails] = useState<Details | null>(null);
  const [flash, setFlash] = useState<{ text: string; error: boolean } | null>(null);

  // A diagram rating rates the editor text, or the last text that rendered while the spec has errors.
  const ratedText = state.diagnostics.length > 0 ? state.renderedText : state.text;
  const [diagramKey, setDiagramKey] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setDiagramKey(null);
    if (ratedText !== null) void studio.feedback.diagramKey(ratedText).then((k) => live && setDiagramKey(k));
    return () => {
      live = false;
    };
  }, [ratedText, studio.feedback]);
  const diagramRating = diagramKey ? feedback.records.find((r) => r.key === diagramKey)?.rating : undefined;

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), flash.error ? 6000 : 2000);
    return () => clearTimeout(t);
  }, [flash]);

  const rate = async (target: RatingTarget, rating: Rating, subject: string) => {
    const key = target.subject === "turn" ? `turn:${target.turnId}` : diagramKey;
    const saved = key ? studio.feedback.recordFor(key) : undefined;
    let record: FeedbackRecord;
    if (saved?.rating === rating) {
      // Clicking the selected rating again keeps it; a bad one opens its details to edit.
      if (rating === "good") return;
      record = saved;
    } else {
      try {
        record = await studio.feedback.rate(target, rating);
      } catch (e) {
        setFlash({ text: `Can't save the rating: ${(e as Error).message}`, error: true });
        return;
      }
    }
    if (rating === "good") return setFlash({ text: "Rated good. Thanks!", error: false });
    setDetails({ target, record, subject, elements: undefined, saving: false, error: null });
    const [spec, before] = await Promise.all([studio.loadSpec(record.id), record.files.before ? studio.loadSpec(record.id, "before") : undefined]).catch(
      () => [undefined, undefined],
    );
    const elements = new Map<string, SpecElement>();
    for (const text of [spec, before]) if (text !== undefined) for (const e of studio.elementsOf(text)) if (!elements.has(e.id)) elements.set(e.id, e);
    setDetails((d) => (d?.record.id === record.id ? { ...d, elements: [...elements.values()] } : d));
  };

  const saveDetails = async (input: RatingDetails) => {
    if (!details) return;
    const had = details.record.comment || details.record.tags?.length || details.record.elements?.length;
    if (!had && !input.comment?.trim() && !input.tags?.length && !input.elements?.length) return setDetails(null);
    setDetails({ ...details, saving: true, error: null });
    try {
      await studio.feedback.rate(details.target, "bad", input);
      setDetails(null);
      setFlash({ text: "Saved your feedback.", error: false });
    } catch (e) {
      setDetails({ ...details, saving: false, error: (e as Error).message });
    }
  };

  const openAt = (line: number, column?: number) => {
    setSpecOpen(true);
    setPane("diagram");
    // Wait for the drawer to be visible before moving focus into it.
    requestAnimationFrame(() => studio.editor.goTo(line, column));
  };

  return (
    <div className="flex h-full flex-col">
      <TopBar
        specPath={studio.specPath}
        signOut={studio.signIn}
        menu={
          <DiagramMenu
            current={studio.diagram}
            list={diagrams}
            dirty={state.dirty}
            busy={chat.running}
            go={studio.go}
            onCreate={studio.createDiagram}
            onDelete={studio.deleteDiagram}
          />
        }
        state={state}
        specOpen={specOpen}
        onToggleSpec={() => {
          setSpecOpen((o) => !o);
          setPane("diagram");
        }}
        onSave={() => void studio.controller.save()}
        onOpenAt={openAt}
        rating={diagramRating}
        canRate={ratedText !== null && ratedText.trim() !== "" && !chat.running}
        onRate={(r) => ratedText !== null && void rate({ subject: "diagram", specText: ratedText }, r, "the diagram")}
        feedbackOpen={feedbackOpen}
        onToggleFeedback={() => {
          setFeedbackOpen((o) => !o);
          setPane("diagram");
        }}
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
        <main className={`relative min-h-0 min-w-0 flex-1 overflow-hidden ${pane === "chat" ? "max-md:hidden" : ""}`}>
          <Canvas embed={studio.embed} state={state} />
          <SpecDrawer open={specOpen} editor={studio.editor} specPath={studio.specPath} locked={state.turnRunning} onClose={() => setSpecOpen(false)} />
          <FeedbackPanel
            open={feedbackOpen}
            feedback={studio.feedback}
            state={feedback}
            loadSpec={(id) => studio.loadSpec(id)}
            onClose={() => setFeedbackOpen(false)}
          />
          {flash && (
            <p
              role="status"
              className={`absolute bottom-3 left-1/2 z-30 -translate-x-1/2 rounded-md px-3 py-1.5 text-sm shadow-lg ${
                flash.error ? "bg-amber-soft text-amber" : "bg-ink text-white"
              }`}
            >
              {flash.text}
            </p>
          )}
        </main>
        <ChatPanel
          chat={studio.chat}
          state={chat}
          recordFor={(turnId) => feedback.records.find((r) => r.key === `turn:${turnId}`)}
          onRate={(turnId, r) => void rate({ subject: "turn", turnId }, r, "Claude's reply")}
          hiddenOnPhone={pane === "diagram"}
        />
      </div>
      <nav aria-label="Panes" className="flex shrink-0 border-t border-rule bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        <PaneTab label="Diagram" active={pane === "diagram"} onClick={() => setPane("diagram")} icon={<Workflow className="size-5" aria-hidden="true" />} />
        <PaneTab
          label="Chat"
          active={pane === "chat"}
          onClick={() => setPane("chat")}
          icon={<MessagesSquare className="size-5" aria-hidden="true" />}
          busy={chat.running}
        />
      </nav>
      {details && (
        <FeedbackDialog
          subject={details.subject}
          initial={details.record}
          elements={details.elements}
          saving={details.saving}
          error={details.error}
          onSave={(d) => void saveDetails(d)}
          onClose={() => setDetails(null)}
          key={details.record.id}
        />
      )}
    </div>
  );
}

function PaneTab({ label, active, onClick, icon, busy = false }: { label: string; active: boolean; onClick(): void; icon: ReactNode; busy?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs focus-visible:outline-2 focus-visible:outline-cobalt ${
        active ? "text-cobalt" : "text-graphite"
      }`}
    >
      {icon}
      {label}
      {busy && <span className="absolute right-[calc(50%-1.25rem)] top-2.5 size-2 rounded-full bg-cobalt" title="Claude is working" />}
    </button>
  );
}
