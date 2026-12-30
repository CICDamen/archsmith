import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, test } from "vitest";
import { CHAT_MODELS } from "../src/cli/chat-models.js";
import { lessonsBlock, SdkChatModel, SYSTEM_PROMPT } from "../src/cli/chat.js";

/** A client whose tool runner records its request and ends at once. */
function recordingClient() {
  const requests: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        toolRunner(params: Record<string, unknown>) {
          requests.push(params);
          return { async *[Symbol.asyncIterator]() {}, generateToolResponse: async () => null };
        },
      },
    },
  };
  return { client: client as unknown as Anthropic, requests };
}

async function requestFor(id: string, lessons = "") {
  const { client, requests } = recordingClient();
  await new SdkChatModel({ client }).runTurn({
    message: "hi",
    model: CHAT_MODELS.find((m) => m.id === id)!,
    lessons,
    history: [{ role: "user", content: "hi" }],
    tools: [],
    signal: new AbortController().signal,
    onText: () => {},
    append: () => {},
  });
  return requests[0]!;
}

describe("SdkChatModel request per model", () => {
  test("Opus 5.6 runs at medium effort with server-side fallbacks", async () => {
    const req = await requestFor("claude-opus-5-6");
    expect(req).toMatchObject({ model: "claude-opus-5-6", output_config: { effort: "medium" }, fallbacks: "default" });
    expect(req.betas).toEqual(["server-side-fallback-2026-07-01"]);
  });

  test("Haiku 5.5 sends no fallbacks and no fallback beta", async () => {
    const req = await requestFor("claude-haiku-5-5");
    expect(req.model).toBe("claude-haiku-5-5");
    expect(req).not.toHaveProperty("fallbacks");
    expect(req).not.toHaveProperty("betas");
  });

  test("Fable 5.2 runs at high effort", async () => {
    const req = await requestFor("claude-fable-5-2");
    expect(req).toMatchObject({ model: "claude-fable-5-2", output_config: { effort: "high" }, fallbacks: "default" });
  });
});

describe("SdkChatModel lessons", () => {
  test("without lessons there is one cached system block", async () => {
    const req = await requestFor("claude-opus-5-6");
    expect(req.system).toEqual([{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }]);
  });

  test("lessons follow as a second block, leaving the first unchanged", async () => {
    const req = await requestFor("claude-opus-5-6", "- Keep ids stable\n");
    expect(req.system).toEqual([
      { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
      { type: "text", text: lessonsBlock("- Keep ids stable"), cache_control: { type: "ephemeral" } },
    ]);
    expect(lessonsBlock("  \n")).toBeUndefined();
  });
});
