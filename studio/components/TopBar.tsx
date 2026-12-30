import { FileCode2, MessageSquareHeart, Save } from "lucide-react";
import type { ReactNode } from "react";
import type { StudioState } from "../controller.js";
import type { Rating } from "../feedback-controller.js";
import { ProblemsPopover } from "./ProblemsPopover.js";
import { RatingButtons } from "./RatingButtons.js";

interface Props {
  specPath: string;
  /** The diagram menu, in place of the file name. */
  menu: ReactNode;
  state: Readonly<StudioState>;
  specOpen: boolean;
  onToggleSpec(): void;
  onSave(): void;
  onOpenAt(line: number, column?: number): void;
  /** The rating saved for the diagram shown. */
  rating: Rating | undefined;
  /** False until a diagram has rendered. */
  canRate: boolean;
  onRate(rating: Rating): void;
  feedbackOpen: boolean;
  onToggleFeedback(): void;
}

export function TopBar({ specPath, menu, state, specOpen, onToggleSpec, onSave, onOpenAt, rating, canRate, onRate, feedbackOpen, onToggleFeedback }: Props) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 bg-white px-4">
      <span className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
        <img src="/icons/logo.svg" alt="" className="size-6" />
        archsmith
      </span>
      <span className="h-4 w-px bg-rule" aria-hidden="true" />
      {menu}
      {state.dirty && (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-graphite">
          <span className="size-1.5 rounded-full bg-amber" aria-hidden="true" />
          Unsaved
        </span>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <ProblemsPopover specPath={specPath} diagnostics={state.diagnostics} onOpenAt={onOpenAt} />
        <RatingButtons
          current={rating}
          subject={state.diagnostics.length > 0 ? "the last diagram that rendered" : "this diagram"}
          disabled={!canRate}
          onRate={onRate}
        />
        <button
          type="button"
          onClick={onToggleFeedback}
          aria-pressed={feedbackOpen}
          className={`flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-cobalt ${
            feedbackOpen ? "bg-ink text-white" : "text-ink hover:bg-paper"
          }`}
        >
          <MessageSquareHeart className="size-4" aria-hidden="true" />
          Feedback
        </button>
        <button
          type="button"
          onClick={onToggleSpec}
          aria-pressed={specOpen}
          className={`flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-cobalt ${
            specOpen ? "bg-ink text-white" : "text-ink hover:bg-paper"
          }`}
        >
          <FileCode2 className="size-4" aria-hidden="true" />
          Spec
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={state.saving || state.turnRunning}
          className="flex h-8 items-center gap-1.5 rounded-md border border-rule px-2.5 text-sm hover:bg-paper disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-cobalt"
          title="Save (⌘S)"
        >
          <Save className="size-4" aria-hidden="true" />
          {state.saving ? "Saving…" : "Save"}
        </button>
      </div>
    </header>
  );
}
