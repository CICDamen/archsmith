import { ArrowLeft, Check, Sparkles, ThumbsDown, ThumbsUp, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { FeedbackController, FeedbackRecord, FeedbackState, LearnState } from "../feedback-controller.js";
import { ChatError } from "./ChatPanel.js";

interface Props {
  open: boolean;
  feedback: FeedbackController;
  state: Readonly<FeedbackState>;
  /** Fetches a rating's stored spec text. */
  loadSpec(id: string): Promise<string | undefined>;
  onClose(): void;
}

/** Saved ratings, the lessons file and "Learn from feedback", sliding over the canvas from the right. */
export function FeedbackPanel({ open, feedback, state, loadSpec, onClose }: Props) {
  const [viewing, setViewing] = useState<{ record: FeedbackRecord; text: string | undefined } | null>(null);

  const view = async (record: FeedbackRecord) => {
    setViewing({ record, text: undefined });
    const text = await loadSpec(record.id).catch(() => undefined);
    setViewing((v) => (v?.record.id === record.id ? { record, text: text ?? "The stored spec is missing." } : v));
  };

  return (
    <aside
      aria-label="Feedback"
      aria-hidden={!open}
      inert={!open}
      className={`absolute inset-y-0 right-0 z-20 flex w-[min(30rem,100%)] flex-col border-l border-rule bg-white shadow-xl transition-transform duration-200 motion-reduce:transition-none ${
        open ? "translate-x-0" : "translate-x-full"
      }`}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-rule px-3">
        {viewing ? (
          <button type="button" onClick={() => setViewing(null)} className="flex items-center gap-1.5 rounded p-1 text-sm hover:bg-paper">
            <ArrowLeft className="size-4" aria-hidden="true" />
            Feedback
          </button>
        ) : (
          <span className="text-sm font-medium">Feedback</span>
        )}
        <span className="min-w-0 truncate text-xs text-graphite" title={state.dir}>
          {viewing ? `${viewing.record.specFile} · ${formatTime(viewing.record.time)} · read-only` : state.dir}
        </span>
        <button type="button" onClick={onClose} className="ml-auto rounded p-1 text-graphite hover:bg-paper" aria-label="Close feedback">
          <X className="size-4" />
        </button>
      </div>
      {state.error && <p className="bg-amber-soft px-3 py-2 text-sm text-amber">{state.error}</p>}
      {viewing ? (
        <pre className="min-h-0 flex-1 overflow-auto bg-paper px-3 py-2 font-mono text-xs leading-relaxed">{viewing.text ?? "Loading…"}</pre>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Learn feedback={feedback} learn={state.learn} />
          <Lessons feedback={feedback} saved={state.lessons} />
          <Ratings feedback={feedback} records={state.records} onView={(r) => void view(r)} />
        </div>
      )}
    </aside>
  );
}

function Learn({ feedback, learn }: { feedback: FeedbackController; learn: LearnState }) {
  const busy = learn.status === "running" || learn.status === "proposed";
  return (
    <section className="border-b border-rule px-3 py-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">Learn from feedback</h3>
        <button
          type="button"
          disabled={busy}
          onClick={() => void feedback.learn()}
          className="ml-auto flex h-7 items-center gap-1.5 rounded-md bg-ink px-2.5 text-xs text-white disabled:opacity-50"
        >
          <Sparkles className="size-3.5" aria-hidden="true" />
          {learn.status === "running" ? "Asking Claude…" : "Learn from feedback"}
        </button>
      </div>
      <p className="mt-1 text-xs text-graphite">Claude reads the ratings no earlier run has looked at and proposes lessons. Nothing changes until you accept one.</p>
      <LearnResult feedback={feedback} learn={learn} />
    </section>
  );
}

function LearnResult({ feedback, learn }: { feedback: FeedbackController; learn: LearnState }) {
  const note = (text: string) => (
    <div className="mt-2 flex items-start gap-2 rounded-md bg-paper px-2.5 py-2 text-sm">
      <span className="flex-1">{text}</span>
      <button type="button" onClick={() => feedback.dismissLearn()} className="text-graphite" aria-label="Dismiss">
        <X className="size-3.5" />
      </button>
    </div>
  );
  const more = (n: number) => (n > 0 ? ` ${n} more ratings wait for the next run.` : "");
  switch (learn.status) {
    case "idle":
    case "running":
      return null;
    case "nothing_new":
      return note("No new feedback since the last run. Rate some diagrams or replies first.");
    case "no_lessons":
      return note(`Claude found no lesson in ${learn.count === 1 ? "the new rating" : `the ${learn.count} new ratings`}.${more(learn.more)}`);
    case "done":
      return note(`${learn.accepted === 0 ? "No lessons added" : learn.accepted === 1 ? "Added 1 lesson" : `Added ${learn.accepted} lessons`}.${more(learn.more)}`);
    case "error":
      return (
        <div className="mt-2 text-sm">
          <ChatError error={{ kind: learn.kind, message: learn.message }} />
          <button type="button" onClick={() => feedback.dismissLearn()} className="mt-1 text-xs text-graphite underline">
            Dismiss
          </button>
        </div>
      );
    case "proposed": {
      const open = learn.decisions.filter((d) => d.accept === undefined).length;
      return (
        <div className="mt-3 flex flex-col gap-2">
          <ol className="flex flex-col gap-2">
            {learn.proposals.map((p, i) => {
              const d = learn.decisions[i]!;
              return (
                <li key={i} className={`rounded-md border p-2 ${d.accept === true ? "border-cobalt" : d.accept === false ? "border-rule opacity-60" : "border-rule"}`}>
                  <textarea
                    aria-label={`Proposed lesson ${i + 1}`}
                    rows={2}
                    value={d.text}
                    disabled={learn.saving || d.accept === false}
                    onChange={(e) => feedback.decide(i, { text: e.target.value })}
                    className="w-full resize-y rounded border border-transparent px-1 py-0.5 text-sm outline-none focus:border-cobalt disabled:bg-transparent"
                  />
                  <div className="mt-1 flex items-center gap-2">
                    <span className="text-[11px] text-graphite">
                      From {p.ratingIds.length === 1 ? "1 rating" : `${p.ratingIds.length} ratings`}: <span className="font-mono">{p.ratingIds.join(", ")}</span>
                    </span>
                    <span className="ml-auto flex gap-1">
                      <button
                        type="button"
                        aria-pressed={d.accept === false}
                        disabled={learn.saving}
                        onClick={() => feedback.decide(i, { accept: false })}
                        className={`rounded px-2 py-0.5 text-xs ${d.accept === false ? "bg-ink text-white" : "text-graphite hover:bg-paper"}`}
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        aria-pressed={d.accept === true}
                        disabled={learn.saving || d.text.trim() === ""}
                        onClick={() => feedback.decide(i, { accept: true })}
                        className={`flex items-center gap-1 rounded px-2 py-0.5 text-xs ${d.accept === true ? "bg-cobalt text-white" : "text-cobalt hover:bg-cobalt-soft"}`}
                      >
                        <Check className="size-3" aria-hidden="true" />
                        Accept
                      </button>
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
          <button
            type="button"
            disabled={open > 0 || learn.saving}
            onClick={() => void feedback.finishLearn()}
            className="self-end rounded-md bg-cobalt px-3 py-1.5 text-sm text-white disabled:bg-rule disabled:text-graphite"
          >
            {learn.saving ? "Saving…" : open > 0 ? `Decide ${open} more` : "Save decisions"}
          </button>
        </div>
      );
    }
  }
}

function Lessons({ feedback, saved }: { feedback: FeedbackController; saved: string }) {
  const [text, setText] = useState(saved);
  const [saving, setSaving] = useState(false);
  // Accepted proposals change the saved text; show them unless the user is mid-edit.
  const [base, setBase] = useState(saved);
  useEffect(() => {
    if (saved !== base) {
      if (text === base) setText(saved);
      setBase(saved);
    }
  }, [saved, base, text]);
  const dirty = text !== saved;

  return (
    <section className="border-b border-rule px-3 py-3">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">Lessons</h3>
        <span className="text-xs text-graphite">lessons.md · every chat turn follows these</span>
        {dirty && (
          <span className="ml-auto flex gap-1">
            <button type="button" onClick={() => setText(saved)} className="rounded px-2 py-0.5 text-xs text-graphite hover:bg-paper">
              Revert
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                await feedback.saveLessons(text);
                setSaving(false);
              }}
              className="rounded bg-cobalt px-2 py-0.5 text-xs text-white disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </span>
        )}
      </div>
      <textarea
        aria-label="Lessons"
        rows={Math.min(10, Math.max(3, text.split("\n").length))}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="- Put data stores in a Storage group"
        className="mt-2 w-full resize-y rounded-md border border-rule px-2.5 py-1.5 font-mono text-xs leading-relaxed outline-none focus:border-cobalt"
      />
    </section>
  );
}

function Ratings({ feedback, records, onView }: { feedback: FeedbackController; records: readonly FeedbackRecord[]; onView(r: FeedbackRecord): void }) {
  return (
    <section className="px-3 py-3">
      <h3 className="text-sm font-medium">
        Ratings <span className="font-normal text-graphite">{records.length}</span>
      </h3>
      {records.length === 0 ? (
        <p className="mt-1 text-xs text-graphite">Rate the diagram from the top bar or a reply in the chat. Ratings land here.</p>
      ) : (
        <ul className="mt-2 flex flex-col divide-y divide-rule">
          {records.map((r) => (
            <li key={r.id} className="flex gap-2 py-2">
              {r.rating === "good" ? (
                <ThumbsUp className="mt-0.5 size-4 shrink-0 text-cobalt" aria-label="Good" />
              ) : (
                <ThumbsDown className="mt-0.5 size-4 shrink-0 text-amber" aria-label="Bad" />
              )}
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-graphite">
                  <span>{formatTime(r.time)}</span>
                  <span>{r.subject === "turn" ? "chat reply" : "diagram"}</span>
                  <span className="truncate">{r.specFile}</span>
                </p>
                {r.message && <p className="mt-0.5 truncate text-xs text-graphite">“{r.message}”</p>}
                {r.comment && <p className="mt-0.5 whitespace-pre-wrap">{r.comment}</p>}
                {(r.tags?.length ?? 0) + (r.elements?.length ?? 0) > 0 && (
                  <p className="mt-1 flex flex-wrap gap-1">
                    {r.tags?.map((t) => (
                      <span key={t} className="rounded-full bg-paper px-2 text-[11px] text-graphite">
                        {t}
                      </span>
                    ))}
                    {r.elements?.map((e) => (
                      <span key={e} className="rounded bg-paper px-1.5 font-mono text-[11px] text-graphite">
                        {e}
                      </span>
                    ))}
                  </p>
                )}
                <p className="mt-1 flex gap-3 text-xs">
                  <button type="button" onClick={() => onView(r)} className="text-cobalt hover:underline">
                    Open spec
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm("Delete this rating and its snapshots?")) void feedback.remove(r.id);
                    }}
                    className="flex items-center gap-1 text-graphite hover:text-danger"
                  >
                    <Trash2 className="size-3" aria-hidden="true" />
                    Delete
                  </button>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
