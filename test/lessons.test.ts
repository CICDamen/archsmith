import Anthropic from "@anthropic-ai/sdk";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test } from "vitest";
import { AgentSdkLessonProposer, type QueryFn } from "../src/cli/agent-chat.js";
import { ChatTurnError } from "../src/cli/chat.js";
import { CHAT_MODELS } from "../src/cli/chat-models.js";
import type { FeedbackRecord } from "../src/cli/feedback-store.js";
import { cleanProposals, learnPrompt, SdkLessonProposer, type RatingForLearning } from "../src/cli/lessons.js";

const model = CHAT_MODELS[0]!;
const record = (id: string, fields: Partial<FeedbackRecord> = {}): FeedbackRecord => ({
  id,
  time: "2026-12-30T10:00:00.000Z",
  rating: "bad",
  subject: "diagram",
  specFile: "spec.arch.yaml",
  key: `diagram:${id}`,
  files: { spec: `snapshots/${id}.arch.yaml` },
  catalogIds: [],
  archsmithVersion: "0.1.0",
  ...fields,
});
const ratings: RatingForLearning[] = [
  { record: record("r1", { comment: "storage is scattered", tags: ["grouping"] }), spec: "nodes:\n  db: { service: aws-rds }\n" },
  { record: record("r2", { subject: "turn", message: "add a cache", reply: "Added.", rating: "good" }), spec: "after\n", before: "before\n" },
];

describe("learn prompt", () => {
  test("holds the existing lessons and each rating with its details and specs", () => {
    const prompt = learnPrompt(ratings, "- Keep ids\n");
    expect(prompt).toContain("<existing_lessons>\n- Keep ids\n</existing_lessons>");
    expect(prompt).toContain('<rating id="r1" rating="bad" subject="diagram" spec_file="spec.arch.yaml">');
    expect(prompt).toContain("<comment>storage is scattered</comment>\n<tags>grouping</tags>");
    expect(prompt).toContain("<user_request>add a cache</user_request>");
    expect(prompt).toContain("<spec_before>\nbefore\n</spec_before>\n<spec_after>\nafter\n</spec_after>");
    expect(learnPrompt([], "")).toContain("(none)");
  });

  test("proposals keep only cited ids that were sent, drop blank text and cap at five", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ text: `- Rule ${i}`, ratingIds: ["r1", "zz", "r1"] }));
    const out = cleanProposals([{ text: "  ", ratingIds: [] }, ...many], ratings);
    expect(out).toHaveLength(5);
    expect(out[0]).toEqual({ text: "Rule 0", ratingIds: ["r1"] });
  });
});

describe("SdkLessonProposer", () => {
  function client(parse: (params: Record<string, unknown>) => unknown) {
    return { messages: { parse: async (p: Record<string, unknown>) => parse(p) } } as unknown as Anthropic;
  }

  test("asks for structured output and returns the parsed lessons", async () => {
    let params: Record<string, unknown> = {};
    const proposer = new SdkLessonProposer({
      client: client((p) => {
        params = p;
        return { stop_reason: "end_turn", parsed_output: { lessons: [{ text: "Group data stores", ratingIds: ["r1"] }] } };
      }),
    });
    expect(await proposer.propose({ ratings, lessons: "", model })).toEqual([{ text: "Group data stores", ratingIds: ["r1"] }]);
    expect(params).toMatchObject({ model: model.id, output_config: { effort: model.effort, format: expect.objectContaining({ type: "json_schema" }) } });
  });

  test("missing credentials give the chat's auth help", async () => {
    const proposer = new SdkLessonProposer({
      client: client(() => {
        throw new Anthropic.CredentialsError("Could not resolve authentication method.");
      }),
    });
    await expect(proposer.propose({ ratings, lessons: "", model })).rejects.toMatchObject({ kind: "auth", message: expect.stringContaining("ant auth login") });
  });
});

describe("AgentSdkLessonProposer", () => {
  type ToolDef = { name: string; handler: (args: unknown, extra: unknown) => Promise<unknown> };

  /** A Claude Code stand-in that calls propose_lessons with `answer`, then ends with `final`. */
  function scripted(answer: unknown, final: SDKMessage | Error) {
    let tools: ToolDef[] = [];
    const calls: { prompt: string; options: Options }[] = [];
    const createServer = ((cfg: { tools: ToolDef[] }) => {
      tools = cfg.tools;
      return { type: "sdk", name: "x", instance: {} };
    }) as never;
    const queryFn: QueryFn = async function* (args) {
      calls.push(args);
      if (answer !== undefined) await tools.find((t) => t.name === "propose_lessons")!.handler(answer, undefined);
      if (final instanceof Error) throw final;
      yield final;
    };
    return { calls, proposer: new AgentSdkLessonProposer({ queryFn, env: { CLAUDE_CODE_OAUTH_TOKEN: "t" }, createServer }) };
  }
  const ok = { type: "result", subtype: "success", is_error: false, result: "" } as unknown as SDKMessage;

  test("returns what Claude hands to propose_lessons, with only that tool allowed", async () => {
    const { calls, proposer } = scripted({ lessons: [{ text: "Group data stores", ratingIds: ["r1"] }] }, ok);
    expect(await proposer.propose({ ratings, lessons: "", model })).toEqual([{ text: "Group data stores", ratingIds: ["r1"] }]);
    const options = calls[0]!.options;
    expect(options.tools).toEqual([]);
    expect(options.allowedTools).toEqual(["mcp__archsmith-learn__propose_lessons"]);
    expect(options.maxTurns).toBe(2);
    expect(calls[0]!.prompt).toContain('<rating id="r1"');
  });

  test("no tool call is an error, and a missing login gives the subscription help", async () => {
    await expect(scripted(undefined, ok).proposer.propose({ ratings, lessons: "", model })).rejects.toBeInstanceOf(ChatTurnError);
    await expect(scripted(undefined, new Error("Not logged in · Please run /login")).proposer.propose({ ratings, lessons: "", model })).rejects.toMatchObject({
      kind: "auth",
      message: expect.stringContaining("claude setup-token"),
    });
  });
});
