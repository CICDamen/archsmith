import { ThumbsDown, ThumbsUp } from "lucide-react";
import type { Rating } from "../feedback-controller.js";

interface Props {
  /** The rating saved for this subject. */
  current: Rating | undefined;
  /** What is rated, for screen readers: "this diagram", "this reply". */
  subject: string;
  disabled?: boolean;
  size?: "sm" | "md";
  onRate(rating: Rating): void;
}

export function RatingButtons({ current, subject, disabled, size = "md", onRate }: Props) {
  const box = size === "sm" ? "size-6" : "size-8";
  const icon = size === "sm" ? "size-3.5" : "size-4";
  const button = (rating: Rating) => {
    const selected = current === rating;
    const Icon = rating === "good" ? ThumbsUp : ThumbsDown;
    return (
      <button
        type="button"
        disabled={disabled}
        aria-pressed={selected}
        aria-label={`Rate ${subject} ${rating}`}
        title={rating === "good" ? "Good: keep doing this" : "Bad: tell Claude what to fix"}
        onClick={() => onRate(rating)}
        className={`grid ${box} place-items-center rounded-md focus-visible:outline-2 focus-visible:outline-cobalt disabled:opacity-40 ${
          selected ? (rating === "good" ? "bg-cobalt-soft text-cobalt" : "bg-amber-soft text-amber") : "text-graphite enabled:hover:bg-paper"
        }`}
      >
        <Icon className={`${icon} ${selected ? "fill-current" : ""}`} aria-hidden="true" />
      </button>
    );
  };
  return (
    <span className="flex items-center gap-0.5">
      {button("good")}
      {button("bad")}
    </span>
  );
}
