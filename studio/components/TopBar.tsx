import { FileCode2, LogOut, MessageSquareHeart, Save } from "lucide-react";
import type { ReactNode } from "react";
import type { StudioState } from "../controller.js";
import type { Rating } from "../feedback-controller.js";
import { ProblemsPopover } from "./ProblemsPopover.js";
import { RatingButtons } from "./RatingButtons.js";

interface Props {
  specPath: string;
  /** Offer to sign out: the studio asks for a sign-in. */
  signOut: boolean;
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

export function TopBar({ specPath, signOut, menu, state, specOpen, onToggleSpec, onSave, onOpenAt, rating, canRate, onRate, feedbackOpen, onToggleFeedback }: Props) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 bg-white px-3 sm:gap-3 sm:px-4">
      <span className="flex shrink-0 items-center gap-2 text-[15px] font-semibold tracking-tight">
        <img src="/icons/logo.svg" alt="archsmith" className="size-6" />
        <span className="hidden sm:inline" aria-hidden="true">
          archsmith
        </span>
      </span>
      <span className="hidden h-4 w-px bg-rule sm:block" aria-hidden="true" />
      <div className="flex min-w-0">{menu}</div>
      {state.dirty && (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-graphite" title="Unsaved">
          <span className="size-1.5 rounded-full bg-amber" aria-hidden="true" />
          <span className="max-sm:sr-only">Unsaved</span>
        </span>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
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
          className={`flex h-8 items-center gap-1.5 rounded-md px-2 text-sm sm:px-2.5 focus-visible:outline-2 focus-visible:outline-cobalt ${
            feedbackOpen ? "bg-ink text-white" : "text-ink hover:bg-paper"
          }`}
        >
          <MessageSquareHeart className="size-4" aria-hidden="true" />
          <span className="max-sm:sr-only">Feedback</span>
        </button>
        <button
          type="button"
          onClick={onToggleSpec}
          aria-pressed={specOpen}
          className={`flex h-8 items-center gap-1.5 rounded-md px-2 text-sm sm:px-2.5 focus-visible:outline-2 focus-visible:outline-cobalt ${
            specOpen ? "bg-ink text-white" : "text-ink hover:bg-paper"
          }`}
        >
          <FileCode2 className="size-4" aria-hidden="true" />
          <span className="max-sm:sr-only">Spec</span>
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={state.saving || state.turnRunning}
          className="flex h-8 items-center gap-1.5 rounded-md border border-rule px-2 text-sm sm:px-2.5 hover:bg-paper disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-cobalt"
          title="Save (⌘S)"
        >
          <Save className="size-4" aria-hidden="true" />
          <span className="max-sm:sr-only">{state.saving ? "Saving…" : "Save"}</span>
        </button>
        {signOut && (
          <form method="post" action="/logout" className="flex">
            <button
              type="submit"
              title="Sign out"
              className="flex size-8 items-center justify-center rounded-md text-graphite hover:bg-paper hover:text-ink focus-visible:outline-2 focus-visible:outline-cobalt"
            >
              <LogOut className="size-4" aria-hidden="true" />
              <span className="sr-only">Sign out</span>
            </button>
          </form>
        )}
      </div>
    </header>
  );
}
