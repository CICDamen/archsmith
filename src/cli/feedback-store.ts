import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./files.js";

export const FEEDBACK_TAGS = ["layout", "grouping", "services", "labels", "flows"] as const;
export type FeedbackTag = (typeof FEEDBACK_TAGS)[number];
export type Rating = "good" | "bad";
export type FeedbackSubject = "diagram" | "turn";

/** Ids of ratings: safe to build file names from. */
export const FEEDBACK_ID = /^[a-z0-9-]+$/;

/** One line of `feedback.jsonl`. File paths are relative to the feedback directory. */
export interface FeedbackRecord {
  id: string;
  /** ISO 8601 time the rating was saved. */
  time: string;
  rating: Rating;
  subject: FeedbackSubject;
  /** The spec file the studio was editing, as given on the command line. */
  specFile: string;
  /** What was rated: `turn:<turnId>` or `diagram:<sha256 of the spec text>`. Rating a key again replaces its record. */
  key: string;
  files: { spec: string; before?: string; drawio?: string };
  /** Ids of the catalog entries the spec uses. */
  catalogIds: string[];
  archsmithVersion: string;
  /** For turns: the model that ran the turn, the user's message and the reply. */
  model?: string;
  message?: string;
  reply?: string;
  comment?: string;
  tags?: FeedbackTag[];
  /** Ids of the nodes and groups, and `from->to` of the flows, the rating is about. */
  elements?: string[];
}

/** What a caller gives to save a rating; the store adds the id, time and file names. */
export interface NewFeedback {
  rating: Rating;
  subject: FeedbackSubject;
  specFile: string;
  key: string;
  spec: string;
  before?: string;
  drawio?: string;
  catalogIds: string[];
  archsmithVersion: string;
  model?: string;
  message?: string;
  reply?: string;
  comment?: string;
  tags?: FeedbackTag[];
  elements?: string[];
}

function newId(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

/**
 * The feedback directory: `feedback.jsonl` with one record per rating,
 * `snapshots/` with each rating's spec and `.drawio`, `lessons.md`, and
 * `learn-state.json` with the ids of ratings "Learn from feedback" has used.
 * Nothing is created until the first write.
 */
export class FeedbackStore {
  constructor(readonly dir: string) {}

  private get file(): string {
    return join(this.dir, "feedback.jsonl");
  }

  private get lessonsFile(): string {
    return join(this.dir, "lessons.md");
  }

  private get learnStateFile(): string {
    return join(this.dir, "learn-state.json");
  }

  private read(): FeedbackRecord[] {
    let text: string;
    try {
      text = readFileSync(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    const records: FeedbackRecord[] = [];
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      try {
        records.push(JSON.parse(line) as FeedbackRecord);
      } catch {
        // A line cut short by a crash; the other records still load.
      }
    }
    return records;
  }

  private write(records: FeedbackRecord[]): void {
    writeAtomic(this.file, records.map((r) => `${JSON.stringify(r)}\n`).join(""));
  }

  private removeFiles(record: FeedbackRecord): void {
    for (const f of Object.values(record.files)) if (f) rmSync(join(this.dir, f), { force: true });
  }

  /** Every rating, newest first. */
  list(): FeedbackRecord[] {
    return this.read().reverse();
  }

  get(id: string): FeedbackRecord | undefined {
    return FEEDBACK_ID.test(id) ? this.read().find((r) => r.id === id) : undefined;
  }

  /** The rating saved for each key. */
  byKey(): Map<string, FeedbackRecord> {
    return new Map(this.read().map((r) => [r.key, r]));
  }

  /** Saves a rating, replacing any earlier rating of the same key along with its snapshots. */
  save(input: NewFeedback): FeedbackRecord {
    const id = newId();
    const snap = (suffix: string) => join("snapshots", `${id}${suffix}`);
    const files: FeedbackRecord["files"] = { spec: snap(".arch.yaml") };
    if (input.before !== undefined) files.before = snap(".before.arch.yaml");
    if (input.drawio !== undefined) files.drawio = snap(".drawio");

    mkdirSync(join(this.dir, "snapshots"), { recursive: true });
    writeAtomic(join(this.dir, files.spec), input.spec);
    if (files.before) writeAtomic(join(this.dir, files.before), input.before!);
    if (files.drawio) writeAtomic(join(this.dir, files.drawio), input.drawio!);

    const record: FeedbackRecord = {
      id,
      time: new Date().toISOString(),
      rating: input.rating,
      subject: input.subject,
      specFile: input.specFile,
      key: input.key,
      files,
      catalogIds: input.catalogIds,
      archsmithVersion: input.archsmithVersion,
    };
    for (const k of ["model", "message", "reply", "comment"] as const) if (input[k] !== undefined) record[k] = input[k];
    if (input.tags?.length) record.tags = input.tags;
    if (input.elements?.length) record.elements = input.elements;

    const existing = this.read();
    const replaced = existing.filter((r) => r.key === input.key);
    if (replaced.length === 0) {
      // One write per record, so studios sharing the directory never interleave lines.
      appendFileSync(this.file, `${JSON.stringify(record)}\n`);
    } else {
      this.write([...existing.filter((r) => r.key !== input.key), record]);
      for (const r of replaced) this.removeFiles(r);
    }
    return record;
  }

  /** Deletes a rating and its snapshots. Returns whether it existed. */
  delete(id: string): boolean {
    if (!FEEDBACK_ID.test(id)) return false;
    const records = this.read();
    const record = records.find((r) => r.id === id);
    if (!record) return false;
    this.write(records.filter((r) => r.id !== id));
    this.removeFiles(record);
    return true;
  }

  /** A stored snapshot of a rating, or undefined if the rating or file is gone. */
  snapshot(id: string, which: keyof FeedbackRecord["files"]): string | undefined {
    const file = this.get(id)?.files[which];
    if (!file) return undefined;
    try {
      return readFileSync(join(this.dir, file), "utf8");
    } catch {
      return undefined;
    }
  }

  /** The content of `lessons.md`, or an empty string when there is none. */
  lessons(): string {
    try {
      return readFileSync(this.lessonsFile, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw e;
    }
  }

  saveLessons(text: string): void {
    writeAtomic(this.lessonsFile, text);
  }

  /** Adds lessons to the end of `lessons.md`, one bullet each. */
  appendLessons(lessons: string[]): void {
    if (lessons.length === 0) return;
    const current = this.lessons();
    const sep = current === "" || current.endsWith("\n") ? "" : "\n";
    this.saveLessons(`${current}${sep}${lessons.map((l) => `- ${l.trim()}\n`).join("")}`);
  }

  /** Ids of the ratings "Learn from feedback" has already used. */
  seen(): Set<string> {
    if (!existsSync(this.learnStateFile)) return new Set();
    try {
      const state = JSON.parse(readFileSync(this.learnStateFile, "utf8")) as { seen?: unknown };
      return new Set(Array.isArray(state.seen) ? state.seen.filter((s): s is string => typeof s === "string") : []);
    } catch {
      return new Set();
    }
  }

  markSeen(ids: Iterable<string>): void {
    const seen = this.seen();
    for (const id of ids) seen.add(id);
    writeAtomic(this.learnStateFile, `${JSON.stringify({ seen: [...seen].sort() }, null, 2)}\n`);
  }
}
