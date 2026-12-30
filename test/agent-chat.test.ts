import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, test } from "vitest";
import { AgentSdkChatModel, mcpTools, subscriptionEnv, type QueryFn } from "../src/cli/agent-chat.js";
import { ChatTurnError, lessonsBlock, SdkChatModel, SYSTEM_PROMPT, type ChatModel } from "../src/cli/chat.js";
import { createChatTools } from "../src/cli/chat-tools.js";
import { CHAT_MODELS, type ChatModelInfo } from "../src/cli/chat-models.js";
import { defaultChatModel } from "../src/cli/commands.js";

const delta = (text: string) =>
  ({ type: "stream_event", session_id: "s1", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } }) as unknown as SDKMessage;
const result = (fields: Record<string, unknown>) => ({ type: "result", session_id: "s1", ...fields }) as unknown as SDKMessage;

/** A scripted Claude Code: each call yields the next script and records the options it got. */
function scripted(scripts: SDKMessage[][]) {
  const calls: { prompt: string; options: Options }[] = [];
  const queryFn: QueryFn = async function* (args) {
    calls.push(args);
    yield* scripts.shift() ?? [];
  };
  return { calls, queryFn };
}

const modelInfo = (id: string): ChatModelInfo => CHAT_MODELS.find((m) => m.id === id)!;

function turnArgs(
  message: string,
  onText: (t: string) => void = () => {},
  model: ChatModelInfo = modelInfo("claude-opus-5-6"),
  lessons = "",
): Parameters<ChatModel["runTurn"]>[0] {
  return { message, model, lessons, history: [], tools: [], signal: new AbortController().signal, onText, append: () => {} };
}

const messageStart = () => ({ type: "stream_event", session_id: "s1", event: { type: "message_start" } }) as unknown as SDKMessage;

describe("AgentSdkChatModel", () => {
  test("lessons reach the system prompt of every query, a resumed session included", async () => {
    const ok = [result({ subtype: "success", is_error: false, result: "ok" })];
    const { calls, queryFn } = scripted([ok, ok]);
    const model = new AgentSdkChatModel({ queryFn, env: {} });
    await model.runTurn(turnArgs("first"));
    await model.runTurn(turnArgs("second", () => {}, modelInfo("claude-opus-5-6"), "- Put data stores in a Storage group\n"));
    expect(calls[0]!.options.systemPrompt).toBe(SYSTEM_PROMPT);
    expect(calls[1]!.options.resume).toBe("s1");
    expect(calls[1]!.options.systemPrompt).toBe(`${SYSTEM_PROMPT}\n\n${lessonsBlock("- Put data stores in a Storage group")}`);
  });

  test("text from separate assistant messages is kept apart", async () => {
    const { queryFn } = scripted([
      [messageStart(), delta("Added a cache."), messageStart(), delta("I also renamed it."), result({ subtype: "success", is_error: false, result: "" })],
    ]);
    let text = "";
    await new AgentSdkChatModel({ queryFn, env: {} }).runTurn(turnArgs("go", (t) => (text += t)));
    expect(text).toBe("Added a cache.\n\nI also renamed it.");
  });

  test("streams text, offers only its own tools, and resumes the session on the next turn", async () => {
    const { calls, queryFn } = scripted([
      [delta("Added "), delta("a cache."), result({ subtype: "success", is_error: false, result: "Added a cache." })],
      [result({ subtype: "success", is_error: false, result: "ok" })],
    ]);
    const model = new AgentSdkChatModel({ queryFn, env: { CLAUDE_CODE_OAUTH_TOKEN: "t", ANTHROPIC_API_KEY: "k" } });
    let text = "";
    expect(await model.runTurn(turnArgs("add a cache", (t) => (text += t)))).toEqual({ stopReason: "end_turn" });
    expect(text).toBe("Added a cache.");

    const first = calls[0]!.options;
    expect(calls[0]!.prompt).toBe("add a cache");
    expect(first.tools).toEqual([]);
    expect(first.settingSources).toEqual([]);
    expect(first.allowedTools).toEqual(["mcp__archsmith__*"]);
    expect(first.permissionMode).toBe("dontAsk");
    expect(first.resume).toBeUndefined();
    expect(first.env?.CLAUDE_CODE_OAUTH_TOKEN).toBe("t");
    expect(first.env?.ANTHROPIC_API_KEY).toBeUndefined();

    await model.runTurn(turnArgs("again"));
    expect(calls[1]!.options.resume).toBe("s1");
  });

  test("each query gets the turn's model and effort, resumed sessions included", async () => {
    const ok = [result({ subtype: "success", is_error: false, result: "ok" })];
    const { calls, queryFn } = scripted([ok, ok]);
    const model = new AgentSdkChatModel({ queryFn, env: {} });
    await model.runTurn(turnArgs("one"));
    await model.runTurn(turnArgs("two", () => {}, modelInfo("claude-fable-5-2")));
    expect(calls[0]!.options).toMatchObject({ model: "claude-opus-5-6", effort: "medium" });
    expect(calls[1]!.options).toMatchObject({ model: "claude-fable-5-2", effort: "high", resume: "s1" });
  });

  test("reset starts a new Claude Code session", async () => {
    const ok = [result({ subtype: "success", is_error: false, result: "ok" })];
    const { calls, queryFn } = scripted([ok, ok]);
    const model = new AgentSdkChatModel({ queryFn, env: {} });
    await model.runTurn(turnArgs("one"));
    model.reset();
    await model.runTurn(turnArgs("two"));
    expect(calls[1]!.options.resume).toBeUndefined();
  });

  test("maps the turn limit and a rejected token to chat errors", async () => {
    const { queryFn } = scripted([
      [result({ subtype: "error_max_turns", is_error: true, errors: [] })],
      [result({ subtype: "success", is_error: true, result: "Failed to authenticate. API Error: 401 OAuth token has expired" })],
    ]);
    const model = new AgentSdkChatModel({ queryFn, env: {} });
    await expect(model.runTurn(turnArgs("a"))).rejects.toMatchObject({ kind: "step_limit" });
    const auth = await model.runTurn(turnArgs("b")).catch((e: unknown) => e);
    expect(auth).toBeInstanceOf(ChatTurnError);
    expect(auth).toMatchObject({ kind: "auth" });
    expect((auth as Error).message).toContain("claude setup-token");
  });

  test("a model Claude Code can't use is reported by name", async () => {
    const { queryFn } = scripted([
      [result({ subtype: "success", is_error: true, result: "There's an issue with the selected model (claude-fable-5-2). It may not exist or you may not have access to it." })],
    ]);
    const model = new AgentSdkChatModel({ queryFn, env: {} });
    const err = await model.runTurn(turnArgs("a", () => {}, modelInfo("claude-fable-5-2"))).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: "model_unavailable" });
    expect((err as Error).message).toMatch(/^Claude Fable 5\.2 isn't available/);
  });

  test("a thrown sign-in failure from Claude Code is an auth error", async () => {
    const queryFn: QueryFn = async function* () {
      throw new Error("Not logged in · Please run /login");
    };
    const model = new AgentSdkChatModel({ queryFn, env: {} });
    await expect(model.runTurn(turnArgs("a"))).rejects.toMatchObject({ kind: "auth" });
  });

  test("the MCP tools run the chat tools and report thrown errors as tool errors", async () => {
    let text = "a: 1\n";
    const tools = createChatTools({ getText: () => text, setText: (t) => (text = t), getCatalogs: () => [], sourceName: "x.arch.yaml" });
    const defs = Object.fromEntries(mcpTools(tools).map((d) => [d.name, d]));
    const read = await defs.read_spec!.handler({}, undefined);
    expect(read.content[0]).toMatchObject({ type: "text", text: "1\ta: 1" });
    const bad = await defs.replace_in_spec!.handler({ old_text: "", new_text: "b" } as never, undefined);
    expect(bad.isError).toBe(true);
  });
});

describe("chat backend choice", () => {
  test("uses Claude Code with a subscription token, otherwise the Claude API", () => {
    expect(defaultChatModel({ CLAUDE_CODE_OAUTH_TOKEN: "t" })).toBeInstanceOf(AgentSdkChatModel);
    expect(defaultChatModel({})).toBeInstanceOf(SdkChatModel);
  });

  test("the Claude Code environment drops API credentials that would outrank the token", () => {
    const env = subscriptionEnv({ PATH: "/bin", ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "a", CLAUDE_CODE_OAUTH_TOKEN: "t" });
    expect(env).toMatchObject({ PATH: "/bin", CLAUDE_CODE_OAUTH_TOKEN: "t" });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
  });
});
