import { describe, expect, test } from "vitest";
import { FEEDBACK_TAGS as SERVER_TAGS } from "../src/cli/feedback-store.js";
import {
  FEEDBACK_TAGS,
  FeedbackController,
  retryMessage,
  type FeedbackDeps,
  type FeedbackRecord,
  type ProposeResult,
} from "../studio/feedback-controller.js";

function record(id: string, key: string, rating: "good" | "bad" = "good", extra: Partial<FeedbackRecord> = {}): FeedbackRecord {
  return {
    id,
    time: "2026-12-30T10:00:00.000Z",
    rating,
    subject: key.startsWith("turn:") ? "turn" : "diagram",
    specFile: "a.arch.yaml",
    key,
    files: { spec: `snapshots/${id}.arch.yaml` },
    catalogIds: [],
    archsmithVersion: "0.1.0",
    ...extra,
  };
}

function setup(over: Partial<FeedbackDeps> = {}) {
  const calls: unknown[][] = [];
  let lessons = "- keep ids\n";
  let n = 0;
  const deps: FeedbackDeps = {
    list: async () => ({ records: [record("r1", "diagram:aa")], dir: "/x/.archsmith" }),
    save: async (target, rating, details) => {
      calls.push(["save", target, rating, details]);
      const key = target.subject === "turn" ? `turn:${target.turnId}` : `diagram:${target.specText}`;
      return record(`new${++n}`, key, rating, details);
    },
    remove: async (id) => void calls.push(["remove", id]),
    loadLessons: async () => lessons,
    saveLessons: async (text) => {
      calls.push(["saveLessons", text]);
      lessons = text;
    },
    propose: async () => ({ status: "nothing_new" }),
    decide: async (runId, decisions) => {
      calls.push(["decide", runId, decisions]);
      return { lessons: lessons + "- accepted\n" };
    },
    diagramKey: async (text) => `diagram:${text}`,
    onChange: () => {},
    ...over,
  };
  return { feedback: new FeedbackController(deps), calls };
}

const PROPOSED: ProposeResult = {
  status: "proposed",
  runId: "run1",
  proposals: [
    { text: "Put data stores in a Storage group", ratingIds: ["r1", "r2"] },
    { text: "Label every flow", ratingIds: ["r3"] },
  ],
  ratingIds: ["r1", "r2", "r3"],
  more: 0,
};

describe("feedback controller", () => {
  test("the page offers the tags the server accepts", () => {
    expect(FEEDBACK_TAGS).toEqual(SERVER_TAGS);
  });

  test("load fetches the records, directory and lessons", async () => {
    const { feedback } = setup();
    await feedback.load();
    expect(feedback.state).toMatchObject({ dir: "/x/.archsmith", lessons: "- keep ids\n", error: null });
    expect(feedback.recordFor("diagram:aa")?.id).toBe("r1");
  });

  test("a load failure is shown, not thrown", async () => {
    const { feedback } = setup({ list: async () => Promise.reject(new Error("down")) });
    await feedback.load();
    expect(feedback.state.error).toContain("down");
  });

  test("rating again replaces the earlier record for the same key, newest first", async () => {
    const { feedback, calls } = setup();
    await feedback.load();
    await feedback.rate({ subject: "turn", turnId: "t1" }, "good");
    await feedback.rate({ subject: "turn", turnId: "t1" }, "bad", { comment: "  keep the id ", tags: [], elements: ["api"] });
    expect(feedback.state.records.map((r) => r.key)).toEqual(["turn:t1", "diagram:aa"]);
    expect(feedback.recordFor("turn:t1")).toMatchObject({ rating: "bad", comment: "keep the id", elements: ["api"] });
    // Empty details are left out, so the server stores only what was given.
    expect(calls.at(-1)).toEqual(["save", { subject: "turn", turnId: "t1" }, "bad", { comment: "keep the id", elements: ["api"] }]);
  });

  test("delete removes the record from the list", async () => {
    const { feedback, calls } = setup();
    await feedback.load();
    await feedback.remove("r1");
    expect(calls).toEqual([["remove", "r1"]]);
    expect(feedback.state.records).toEqual([]);
  });

  test("saving lessons keeps the saved text", async () => {
    const { feedback } = setup();
    expect(await feedback.saveLessons("- one\n")).toBe(true);
    expect(feedback.state.lessons).toBe("- one\n");
    const failing = setup({ saveLessons: async () => Promise.reject(new Error("read-only")) }).feedback;
    expect(await failing.saveLessons("x")).toBe(false);
    expect(failing.state.error).toContain("read-only");
  });

  test("learn reports nothing new, no lessons and errors", async () => {
    expect((await learned({ status: "nothing_new" })).learn).toEqual({ status: "nothing_new" });
    expect((await learned({ status: "no_lessons", ratingIds: ["a", "b"], more: 3 })).learn).toEqual({ status: "no_lessons", count: 2, more: 3 });
    expect((await learned({ status: "error", error: { kind: "auth", message: "sign in" } })).learn).toEqual({ status: "error", kind: "auth", message: "sign in" });
    const { feedback } = setup({ propose: async () => Promise.reject(new Error("offline")) });
    await feedback.learn();
    expect(feedback.state.learn).toMatchObject({ status: "error", kind: "other", message: "offline" });
  });

  test("a run is sent only once every proposal is decided, with edited wording", async () => {
    const { feedback, calls } = setup({ propose: async () => PROPOSED });
    await feedback.learn();
    expect(feedback.state.learn).toMatchObject({ status: "proposed", decisions: [{ accept: undefined }, { accept: undefined }] });
    feedback.decide(0, { text: "Group data stores under Storage", accept: true });
    await feedback.finishLearn();
    expect(calls).toEqual([]);
    feedback.decide(1, { accept: false });
    await feedback.finishLearn();
    expect(calls).toEqual([
      [
        "decide",
        "run1",
        [
          { index: 0, accept: true, text: "Group data stores under Storage" },
          { index: 1, accept: false },
        ],
      ],
    ]);
    expect(feedback.state.learn).toEqual({ status: "done", accepted: 1, more: 0 });
    expect(feedback.state.lessons).toContain("- accepted");
  });

  test("a failed decision keeps the run open to try again", async () => {
    const { feedback } = setup({ propose: async () => PROPOSED, decide: async () => Promise.reject(new Error("stale run")) });
    await feedback.learn();
    feedback.decide(0, { accept: false });
    feedback.decide(1, { accept: false });
    await feedback.finishLearn();
    expect(feedback.state.learn).toMatchObject({ status: "proposed", saving: false });
    expect(feedback.state.error).toContain("stale run");
  });

  test("retry text says it is feedback on the previous turn", () => {
    expect(retryMessage(" keep the id \n")).toBe("Feedback on your last change: keep the id");
  });
});

async function learned(result: ProposeResult) {
  const { feedback } = setup({ propose: async () => result });
  await feedback.learn();
  return feedback.state;
}
