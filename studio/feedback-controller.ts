// The feedback panel's state: saved ratings, lessons and the open "Learn from feedback" run.
// Kept free of the DOM so it can be tested in Node.
import type { ChatErrorKind } from "./chat-controller.js";

export type Rating = "good" | "bad";

/** The tags a bad rating can carry; the server accepts the same list. */
export const FEEDBACK_TAGS = ["layout", "grouping", "services", "labels", "flows"] as const;
export type FeedbackTag = (typeof FEEDBACK_TAGS)[number];

/** A saved rating, as `GET /api/feedback` lists it. */
export interface FeedbackRecord {
  id: string;
  time: string;
  rating: Rating;
  subject: "diagram" | "turn";
  specFile: string;
  key: string;
  files: { spec: string; before?: string; drawio?: string };
  catalogIds: string[];
  archsmithVersion: string;
  model?: string;
  message?: string;
  reply?: string;
  comment?: string;
  tags?: FeedbackTag[];
  elements?: string[];
}

export type RatingTarget = { subject: "diagram"; specText: string } | { subject: "turn"; turnId: string };

export interface RatingDetails {
  comment?: string;
  tags?: FeedbackTag[];
  elements?: string[];
}

export interface ProposedLesson {
  text: string;
  ratingIds: string[];
}

export type ProposeResult =
  | { status: "nothing_new" }
  | { status: "no_lessons"; ratingIds: string[]; more: number }
  | { status: "proposed"; runId: string; proposals: ProposedLesson[]; ratingIds: string[]; more: number }
  | { status: "error"; error: { kind: ChatErrorKind; message: string } };

/** How the user decided on one proposal: accept with its wording, or reject. */
export interface Decision {
  accept: boolean | undefined;
  text: string;
}

export type LearnState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "nothing_new" }
  | { status: "no_lessons"; count: number; more: number }
  | { status: "proposed"; runId: string; proposals: ProposedLesson[]; decisions: Decision[]; more: number; saving: boolean }
  | { status: "done"; accepted: number; more: number }
  | { status: "error"; kind: ChatErrorKind; message: string };

export interface FeedbackState {
  records: FeedbackRecord[];
  /** The feedback directory on the server. */
  dir: string;
  /** The lessons file as last loaded or saved. */
  lessons: string;
  learn: LearnState;
  /** A failure to show in the panel. */
  error: string | null;
}

export interface FeedbackDeps {
  list(): Promise<{ records: FeedbackRecord[]; dir: string }>;
  save(target: RatingTarget, rating: Rating, details: RatingDetails): Promise<FeedbackRecord>;
  remove(id: string): Promise<void>;
  loadLessons(): Promise<string>;
  saveLessons(text: string): Promise<void>;
  propose(): Promise<ProposeResult>;
  decide(runId: string, decisions: { index: number; accept: boolean; text?: string }[]): Promise<{ lessons: string }>;
  /** The key the server stores a diagram rating under: `diagram:<sha256 of the text>`. */
  diagramKey(specText: string): Promise<string>;
  onChange(state: Readonly<FeedbackState>): void;
}

/** The text a retry sends after a bad rating with a comment. */
export function retryMessage(comment: string): string {
  return `Feedback on your last change: ${comment.trim()}`;
}

export class FeedbackController {
  readonly state: FeedbackState = { records: [], dir: "", lessons: "", learn: { status: "idle" }, error: null };

  constructor(private readonly deps: FeedbackDeps) {}

  async load(): Promise<void> {
    try {
      const [{ records, dir }, lessons] = await Promise.all([this.deps.list(), this.deps.loadLessons()]);
      this.state.records = records;
      this.state.dir = dir;
      this.state.lessons = lessons;
      this.state.error = null;
    } catch (e) {
      this.state.error = `Can't load feedback: ${(e as Error).message}`;
    }
    this.emit();
  }

  /** The record saved under `key`, if any. */
  recordFor(key: string): FeedbackRecord | undefined {
    return this.state.records.find((r) => r.key === key);
  }

  diagramKey(specText: string): Promise<string> {
    return this.deps.diagramKey(specText);
  }

  /** Saves a rating, replacing an earlier one for the same diagram text or turn. Throws when the server refuses it. */
  async rate(target: RatingTarget, rating: Rating, details: RatingDetails = {}): Promise<FeedbackRecord> {
    const record = await this.deps.save(target, rating, clean(details));
    this.state.records = [record, ...this.state.records.filter((r) => r.key !== record.key && r.id !== record.id)];
    this.state.error = null;
    this.emit();
    return record;
  }

  async remove(id: string): Promise<void> {
    try {
      await this.deps.remove(id);
      this.state.records = this.state.records.filter((r) => r.id !== id);
      this.state.error = null;
    } catch (e) {
      this.state.error = `Can't delete the rating: ${(e as Error).message}`;
    }
    this.emit();
  }

  /** Saves the lessons text; returns whether it was saved. */
  async saveLessons(text: string): Promise<boolean> {
    try {
      await this.deps.saveLessons(text);
      this.state.lessons = text;
      this.state.error = null;
      return true;
    } catch (e) {
      this.state.error = `Can't save the lessons: ${(e as Error).message}`;
      return false;
    } finally {
      this.emit();
    }
  }

  /** Asks Claude for lessons from the ratings no earlier run has looked at. */
  async learn(): Promise<void> {
    const status = this.state.learn.status;
    if (status === "running" || (status === "proposed" && this.state.learn.saving)) return;
    this.state.learn = { status: "running" };
    this.emit();
    let result: ProposeResult;
    try {
      result = await this.deps.propose();
    } catch (e) {
      result = { status: "error", error: { kind: "other", message: (e as Error).message } };
    }
    if (result.status === "proposed") {
      this.state.learn = {
        status: "proposed",
        runId: result.runId,
        proposals: result.proposals,
        decisions: result.proposals.map((p) => ({ accept: undefined, text: p.text })),
        more: result.more,
        saving: false,
      };
    } else if (result.status === "no_lessons") {
      this.state.learn = { status: "no_lessons", count: result.ratingIds.length, more: result.more };
    } else if (result.status === "error") {
      this.state.learn = { status: "error", ...result.error };
    } else {
      this.state.learn = { status: "nothing_new" };
    }
    this.emit();
  }

  /** Records the user's choice on one proposal of the open run. */
  decide(index: number, decision: Partial<Decision>): void {
    const learn = this.state.learn;
    if (learn.status !== "proposed" || learn.saving || !learn.decisions[index]) return;
    const decisions = learn.decisions.map((d, i) => (i === index ? { ...d, ...decision } : d));
    this.state.learn = { ...learn, decisions };
    this.emit();
  }

  /** Sends the decisions of the open run once every proposal is accepted or rejected. */
  async finishLearn(): Promise<void> {
    const learn = this.state.learn;
    if (learn.status !== "proposed" || learn.saving || learn.decisions.some((d) => d.accept === undefined)) return;
    this.state.learn = { ...learn, saving: true };
    this.emit();
    try {
      const { lessons } = await this.deps.decide(
        learn.runId,
        learn.decisions.map((d, index) => ({ index, accept: d.accept === true, ...(d.accept ? { text: d.text } : {}) })),
      );
      this.state.lessons = lessons;
      this.state.learn = { status: "done", accepted: learn.decisions.filter((d) => d.accept).length, more: learn.more };
      this.state.error = null;
    } catch (e) {
      this.state.learn = { ...learn, saving: false };
      this.state.error = `Can't save the decisions: ${(e as Error).message}`;
    }
    this.emit();
  }

  /** Closes a finished or failed run's message. */
  dismissLearn(): void {
    if (this.state.learn.status === "running" || this.state.learn.status === "proposed") return;
    this.state.learn = { status: "idle" };
    this.emit();
  }

  private emit(): void {
    this.deps.onChange(this.state);
  }
}

function clean(details: RatingDetails): RatingDetails {
  const out: RatingDetails = {};
  const comment = details.comment?.trim();
  if (comment) out.comment = comment;
  if (details.tags?.length) out.tags = [...details.tags];
  if (details.elements?.length) out.elements = [...details.elements];
  return out;
}
