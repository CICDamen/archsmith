import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { FeedbackStore, type NewFeedback } from "../src/cli/feedback-store.js";

let root: string;
let dir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "archsmith-feedback-"));
  dir = join(root, ".archsmith");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const rating = (fields: Partial<NewFeedback> = {}): NewFeedback => ({
  rating: "good",
  subject: "diagram",
  specFile: "spec.arch.yaml",
  key: "diagram:abc",
  spec: "nodes: {}\n",
  drawio: "<mxfile/>",
  catalogIds: ["aws-s3"],
  archsmithVersion: "0.1.0",
  ...fields,
});

describe("feedback store", () => {
  test("creates nothing until the first rating", () => {
    const store = new FeedbackStore(dir);
    expect(store.list()).toEqual([]);
    expect(store.lessons()).toBe("");
    expect(existsSync(dir)).toBe(false);
  });

  test("saves a record per line, with its snapshots in files", () => {
    const store = new FeedbackStore(dir);
    const r = store.save(rating({ subject: "turn", key: "turn:t1", before: "before\n", model: "claude-opus-5-6", message: "m", reply: "r" }));
    expect(r.id).toMatch(/^[a-z0-9-]+$/);
    expect(r.files).toEqual({
      spec: `snapshots/${r.id}.arch.yaml`,
      before: `snapshots/${r.id}.before.arch.yaml`,
      drawio: `snapshots/${r.id}.drawio`,
    });
    const lines = readFileSync(join(dir, "feedback.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual(r);
    expect(readFileSync(join(dir, r.files.before!), "utf8")).toBe("before\n");
    expect(readFileSync(join(dir, r.files.drawio!), "utf8")).toBe("<mxfile/>");
    expect(r).not.toHaveProperty("comment");
  });

  test("rating the same key again replaces the record and its snapshots", () => {
    const store = new FeedbackStore(dir);
    const first = store.save(rating());
    store.save(rating({ key: "diagram:other" }));
    const second = store.save(rating({ rating: "bad", comment: "crowded", tags: ["layout"] }));
    const list = store.list();
    expect(list.map((r) => r.id)).toEqual([second.id, list[1]!.id]);
    expect(list[0]).toMatchObject({ rating: "bad", comment: "crowded", tags: ["layout"] });
    expect(existsSync(join(dir, first.files.spec))).toBe(false);
    expect(store.byKey().get("diagram:abc")!.id).toBe(second.id);
  });

  test("lists newest first and keeps ratings for a new store on the same directory", () => {
    const a = new FeedbackStore(dir).save(rating({ key: "k1" }));
    const b = new FeedbackStore(dir).save(rating({ key: "k2" }));
    expect(new FeedbackStore(dir).list().map((r) => r.id)).toEqual([b.id, a.id]);
  });

  test("deletes a record and its snapshot files", () => {
    const store = new FeedbackStore(dir);
    const r = store.save(rating());
    expect(store.delete(r.id)).toBe(true);
    expect(store.list()).toEqual([]);
    expect(existsSync(join(dir, r.files.spec))).toBe(false);
    expect(existsSync(join(dir, r.files.drawio!))).toBe(false);
    expect(store.delete(r.id)).toBe(false);
    expect(store.delete("../feedback")).toBe(false);
  });

  test("every line of feedback.jsonl parses on its own and a broken line is skipped", () => {
    const store = new FeedbackStore(dir);
    store.save(rating({ key: "k1" }));
    store.save(rating({ key: "k2" }));
    for (const line of readFileSync(join(dir, "feedback.jsonl"), "utf8").trim().split("\n")) expect(() => JSON.parse(line)).not.toThrow();
    writeFileSync(join(dir, "feedback.jsonl"), readFileSync(join(dir, "feedback.jsonl"), "utf8") + '{"id": "cut');
    expect(store.list()).toHaveLength(2);
  });

  test("snapshots are read back by id, and unknown or unsafe ids give nothing", () => {
    const store = new FeedbackStore(dir);
    const r = store.save(rating());
    expect(store.snapshot(r.id, "spec")).toBe("nodes: {}\n");
    expect(store.snapshot(r.id, "before")).toBeUndefined();
    expect(store.snapshot("../../etc/passwd", "spec")).toBeUndefined();
  });

  test("lessons append as bullets and seen ratings are remembered", () => {
    const store = new FeedbackStore(dir);
    store.saveLessons("- Keep ids");
    store.appendLessons(["Put data stores in a Storage group", "  Label every flow "]);
    expect(store.lessons()).toBe("- Keep ids\n- Put data stores in a Storage group\n- Label every flow\n");
    store.markSeen(["b", "a"]);
    store.markSeen(["c"]);
    expect([...store.seen()].sort()).toEqual(["a", "b", "c"]);
  });

  test("the studio guide documents every field of a full record", () => {
    const store = new FeedbackStore(dir);
    store.save(
      rating({ subject: "turn", key: "turn:t1", before: "b\n", model: "m", message: "m", reply: "r", comment: "c", tags: ["layout"], elements: ["api"] }),
    );
    const written = Object.keys(JSON.parse(readFileSync(join(dir, "feedback.jsonl"), "utf8").trim()) as object);
    const guide = readFileSync(join(import.meta.dirname, "..", "docs", "studio.md"), "utf8");
    const table = guide.slice(guide.indexOf("A record in `feedback.jsonl`")).split("\n\n")[1]!;
    const documented = table
      .split("\n")
      .slice(2)
      .flatMap((row) => [...row.split("|")[1]!.matchAll(/`([a-zA-Z]+)`/g)].map((m) => m[1]!));
    expect(documented.sort()).toEqual(written.sort());
  });
});
