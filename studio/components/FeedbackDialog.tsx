import { useEffect, useRef, useState } from "react";
import type { SpecElement } from "../../src/index.js";
import { FEEDBACK_TAGS, type FeedbackTag, type RatingDetails } from "../feedback-controller.js";

interface Props {
  /** What was rated, for the heading: "the diagram", "Claude's reply". */
  subject: string;
  /** Details saved earlier, to edit. */
  initial: RatingDetails;
  /** The nodes, groups and flows the rating can point at; undefined while loading. */
  elements: SpecElement[] | undefined;
  saving: boolean;
  error: string | null;
  onSave(details: RatingDetails): void;
  onClose(): void;
}

/** Optional details for a bad rating, which is already saved without them. */
export function FeedbackDialog({ subject, initial, elements, saving, error, onSave, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [comment, setComment] = useState(initial.comment ?? "");
  const [tags, setTags] = useState<FeedbackTag[]>(initial.tags ?? []);
  const [picked, setPicked] = useState<string[]>(initial.elements ?? []);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  const shown = (elements ?? []).filter((e) => `${e.id} ${e.label}`.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-labelledby="feedback-title"
      className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-lg border border-rule bg-white p-0 text-ink shadow-xl backdrop:bg-ink/30"
    >
      <form
        className="flex max-h-[85vh] flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ comment, tags, elements: picked });
        }}
      >
        <div className="border-b border-rule px-4 py-3">
          <h2 id="feedback-title" className="text-sm font-medium">
            What's wrong with {subject}?
          </h2>
          <p className="mt-0.5 text-xs text-graphite">The bad rating is saved. Details are optional and help Claude learn.</p>
        </div>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-3">
          <label className="flex flex-col gap-1.5 text-sm">
            Comment
            <textarea
              autoFocus
              rows={3}
              maxLength={4000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="The queue should sit between API and DB"
              className="resize-y rounded-md border border-rule px-2.5 py-1.5 text-sm outline-none focus:border-cobalt"
            />
          </label>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm">What it's about</legend>
            <div className="flex flex-wrap gap-1.5">
              {FEEDBACK_TAGS.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tags.includes(t)}
                  onClick={() => setTags((x) => toggle(x, t))}
                  className={`rounded-full border px-2.5 py-0.5 text-xs ${
                    tags.includes(t) ? "border-cobalt bg-cobalt-soft text-cobalt" : "border-rule text-graphite hover:border-graphite"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="flex min-h-0 flex-col gap-1.5">
            <legend className="mb-1.5 text-sm">
              Which parts <span className="text-graphite">{picked.length > 0 && `(${picked.length} picked)`}</span>
            </legend>
            {elements === undefined ? (
              <p className="text-xs text-graphite">Loading the parts of the spec…</p>
            ) : elements.length === 0 ? (
              <p className="text-xs text-graphite">The rated spec has no parts to pick, or doesn't parse.</p>
            ) : (
              <>
                {elements.length > 8 && (
                  <input
                    type="search"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter"
                    aria-label="Filter parts"
                    className="rounded-md border border-rule px-2.5 py-1 text-sm outline-none focus:border-cobalt"
                  />
                )}
                <ul className="max-h-48 overflow-y-auto rounded-md border border-rule">
                  {shown.map((e) => (
                    <li key={e.id}>
                      <label className="flex cursor-pointer items-center gap-2 px-2.5 py-1 text-sm hover:bg-paper">
                        <input type="checkbox" checked={picked.includes(e.id)} onChange={() => setPicked((x) => toggle(x, e.id))} className="accent-cobalt" />
                        <span className="w-10 shrink-0 text-[11px] uppercase tracking-wide text-graphite">{e.kind}</span>
                        <span className="min-w-0 truncate">{e.label}</span>
                        {e.label !== e.id && <span className="ml-auto shrink-0 font-mono text-[11px] text-graphite">{e.id}</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </fieldset>
          {error && <p className="rounded-md bg-amber-soft px-3 py-2 text-sm text-amber">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-rule px-4 py-3">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-sm text-graphite hover:bg-paper">
            Skip
          </button>
          <button type="submit" disabled={saving} className="rounded-md bg-cobalt px-3 py-1.5 text-sm text-white disabled:opacity-60">
            {saving ? "Saving…" : "Save details"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
