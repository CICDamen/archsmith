import { ArrowUp, RotateCcw, Square, SquarePen, Wrench } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ChatController, ChatMessage, ChatModelOption, ChatState } from "../chat-controller.js";
import { retryMessage, type FeedbackRecord, type Rating } from "../feedback-controller.js";
import { ModelMenu } from "./ModelMenu.js";
import { RatingButtons } from "./RatingButtons.js";
import { replyParts } from "../reply-text.js";

const SUGGESTIONS = [
  "Add a queue between the API and the database",
  "Group the storage services together",
  "Which services does this diagram use?",
];

interface Props {
  chat: ChatController;
  state: Readonly<ChatState>;
  /** The rating saved for a turn, if any. */
  recordFor(turnId: string): FeedbackRecord | undefined;
  onRate(turnId: string, rating: Rating): void;
  /** Hide the panel on narrow screens, where it takes turns with the diagram. */
  hiddenOnPhone?: boolean;
}

export function ChatPanel({ chat, state, recordFor, onRate, hiddenOnPhone = false }: Props) {
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [state.messages]);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  const send = () => {
    if (state.running || draft.trim() === "") return;
    void chat.send(draft);
    setDraft("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  return (
    <section
      aria-label="Chat"
      className={`flex min-h-0 flex-1 flex-col bg-white md:w-[400px] md:flex-none md:border-l md:border-rule ${hiddenOnPhone ? "max-md:hidden" : ""}`}
    >
      <div className="flex h-10 shrink-0 items-center border-b border-rule px-4">
        <span className="shrink-0 text-sm font-medium">Chat with Claude</span>
        <div className="ml-2">
          <ModelMenu models={state.models} current={state.model} disabled={state.running} onSelect={(id) => void chat.selectModel(id)} />
        </div>
        <button
          type="button"
          onClick={() => void chat.newChat()}
          disabled={state.running || state.messages.length === 0}
          className="ml-auto flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-graphite hover:bg-paper disabled:opacity-40"
        >
          <SquarePen className="size-3.5" aria-hidden="true" />
          New chat
        </button>
      </div>

      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        {state.messages.length === 0 ? (
          <div className="flex h-full flex-col justify-end gap-3">
            <p className="max-w-[34ch] text-sm leading-relaxed text-graphite">
              Describe the change you want. Claude edits the spec and the diagram redraws as it goes. Nothing is saved until you save.
            </p>
            <div className="flex flex-col items-start gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setDraft(s);
                    input.current?.focus();
                  }}
                  className="rounded-md border border-rule px-2.5 py-1.5 text-left text-sm text-ink hover:border-cobalt hover:text-cobalt"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ol className="flex flex-col gap-5">
            {state.messages.map((m, i) => {
              const last = i === state.messages.length - 1;
              const record = m.turnId ? recordFor(m.turnId) : undefined;
              const retry = last && !state.running && record?.rating === "bad" && record.comment ? record.comment : undefined;
              return (
                <li key={i}>
                  <Message message={m} models={state.models} working={state.running && last} />
                  {m.role === "assistant" && m.turnId && !(state.running && last) && (
                    <div className="mt-1.5 flex items-center gap-2">
                      <RatingButtons size="sm" subject="this reply" current={record?.rating ?? m.rating} onRate={(r) => onRate(m.turnId!, r)} />
                      {retry && (
                        <button
                          type="button"
                          onClick={() => void chat.send(retryMessage(retry))}
                          className="flex items-center gap-1 rounded-md border border-rule px-2 py-0.5 text-xs text-ink hover:border-cobalt hover:text-cobalt"
                        >
                          <RotateCcw className="size-3" aria-hidden="true" />
                          Retry with this feedback
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div className="shrink-0 border-t border-rule p-3">
        <div className="flex items-end gap-2 rounded-lg border border-rule bg-white p-1.5 focus-within:border-cobalt">
          <textarea
            ref={input}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            placeholder="Ask for a change"
            aria-label="Message"
            className="max-h-40 min-h-8 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm leading-normal outline-none placeholder:text-graphite/70"
          />
          {state.running ? (
            <button
              type="button"
              onClick={() => void chat.stop()}
              disabled={state.stopping}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-ink px-2.5 text-sm text-white disabled:opacity-60"
            >
              <Square className="size-3 fill-current" aria-hidden="true" />
              {state.stopping ? "Stopping…" : "Stop"}
            </button>
          ) : (
            <button
              type="button"
              onClick={send}
              disabled={draft.trim() === ""}
              aria-label="Send"
              className="grid size-8 shrink-0 place-items-center rounded-md bg-cobalt text-white disabled:bg-rule disabled:text-graphite focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt"
            >
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
        <p className="mt-1.5 px-1 text-[11px] text-graphite">Enter sends. Shift+Enter adds a line.</p>
      </div>
    </section>
  );
}

function Message({ message, models, working }: { message: ChatMessage; models: readonly ChatModelOption[]; working: boolean }) {
  if (message.role === "user") {
    return (
      <div className="ml-8 whitespace-pre-wrap rounded-lg bg-cobalt-soft px-3 py-2 text-sm leading-relaxed text-ink">{message.text}</div>
    );
  }
  return (
    <div className="flex flex-col gap-2 text-sm leading-relaxed">
      {message.tools.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {message.tools.map((t, i) => (
            <li key={i} className="flex items-center gap-1 rounded bg-paper px-1.5 py-0.5 text-xs text-graphite">
              <Wrench className="size-3" aria-hidden="true" />
              {t}
            </li>
          ))}
        </ul>
      )}
      {message.text && <ReplyText text={message.text} />}
      {working && !message.text && <p className="text-graphite">Working…</p>}
      {message.error && <ChatError error={message.error} />}
      {message.model && <p className="text-[11px] text-graphite">{models.find((m) => m.id === message.model)?.name ?? message.model}</p>}
    </div>
  );
}

function ReplyText({ text }: { text: string }) {
  return (
    <>
      {replyParts(text).map((p, i) =>
        p.code ? (
          <pre key={i} className="overflow-x-auto rounded bg-paper px-2.5 py-1.5 font-mono text-xs">
            {p.text}
          </pre>
        ) : (
          <p key={i} className="whitespace-pre-wrap">
            {p.text.trim()}
          </p>
        ),
      )}
    </>
  );
}

export function ChatError({ error }: { error: NonNullable<ChatMessage["error"]> }) {
  if (error.kind === "auth") {
    return (
      <div className="rounded-lg border border-rule p-3">
        <p className="font-medium">Claude needs credentials</p>
        <p className="mt-1 text-graphite">In a terminal, sign in and then restart archsmith studio:</p>
        <pre className="mt-2 rounded bg-paper px-2.5 py-1.5 font-mono text-xs">ant auth login</pre>
        <p className="mt-2 text-graphite">
          Or set <code className="font-mono text-xs">ANTHROPIC_API_KEY</code> before you start the studio. The rest of the studio works without it.
        </p>
      </div>
    );
  }
  if (error.kind === "stopped") return <p className="text-graphite">Stopped. Edits made so far are kept.</p>;
  return <p className="rounded-md bg-amber-soft px-3 py-2 text-amber">{error.message}</p>;
}
