import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { describe, expect, test } from "vitest";
import { ChatSession, ChatTurnError, SYSTEM_PROMPT, type ChatEvent, type ChatModel } from "../src/cli/chat.js";

const SPEC = "title: T\nnodes:\n  api: { service: aws-lambda }\n";

type Step = { text?: string; tool?: { name: string; input: unknown } } | { throw: unknown } | { waitForAbort: true };

/** A scripted model: runs each step in order, calling the real tools like the SDK runner would. */
class FakeModel implements ChatModel {
  seen: BetaMessageParam[][] = [];
  constructor(private readonly turns: Step[][]) {}

  async runTurn({ history, tools, signal, onText, append }: Parameters<ChatModel["runTurn"]>[0]) {
    this.seen.push([...history]);
    const steps = this.turns.shift() ?? [];
    let n = 0;
    for (const step of steps) {
      if ("throw" in step) throw step.throw;
      if ("waitForAbort" in step) {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
        throw new Anthropic.APIUserAbortError();
      }
      if (step.text) onText(step.text);
      if (step.tool) {
        const id = `tool_${n++}`;
        append({ role: "assistant", content: [{ type: "tool_use", id, name: step.tool.name, input: step.tool.input }] });
        const tool = tools.find((t) => t.name === step.tool!.name)!;
        const result = String(await tool.run(step.tool.input as never));
        append({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result }] });
      } else {
        append({ role: "assistant", content: [{ type: "text", text: step.text ?? "" }] });
      }
    }
    return { stopReason: "end_turn" };
  }
}

function session(model: ChatModel) {
  return new ChatSession({ model, getCatalogs: () => [], sourceName: "spec.arch.yaml" });
}

async function turn(s: ChatSession, message: string, spec = SPEC) {
  const events: ChatEvent[] = [];
  await s.turn(message, spec, (e) => events.push(e));
  return events;
}

describe("chat session", () => {
  test("streams text, tool, spec and done events for an editing turn", async () => {
    const model = new FakeModel([
      [
        { tool: { name: "read_spec", input: {} } },
        { tool: { name: "replace_in_spec", input: { old_text: "aws-lambda", new_text: "aws-rds" } } },
        { text: "Swapped Lambda for SQS." },
      ],
    ]);
    const events = await turn(session(model), "use a queue");
    expect(events.map((e) => e.type)).toEqual(["tool", "tool", "spec", "text", "done"]);
    expect(events[2]).toEqual({ type: "spec", text: SPEC.replace("aws-lambda", "aws-rds") });
  });

  test("history is append-only and the next turn sees earlier messages", async () => {
    const model = new FakeModel([[{ text: "Hi." }], [{ text: "Again." }]]);
    const s = session(model);
    await turn(s, "hello");
    await turn(s, "more");
    expect(model.seen[1]!.slice(0, model.seen[0]!.length)).toEqual(model.seen[0]);
    expect(model.seen[1]!.at(-1)).toEqual({ role: "user", content: "more" });
    expect(s.messages().map((m) => [m.role, m.text])).toEqual([
      ["user", "hello"],
      ["assistant", "Hi."],
      ["user", "more"],
      ["assistant", "Again."],
    ]);
  });

  test("the turn works on the spec text it is given", async () => {
    const model = new FakeModel([[{ tool: { name: "replace_in_spec", input: { old_text: "x:", new_text: "y:" } } }]]);
    const events = await turn(session(model), "rename", "nodes:\n  x: { service: aws-s3 }\n");
    expect(events).toContainEqual({ type: "spec", text: "nodes:\n  y: { service: aws-s3 }\n" });
  });

  test("a question without edits emits no spec event", async () => {
    const events = await turn(session(new FakeModel([[{ text: "It has one node." }]])), "what is in it?");
    expect(events.some((e) => e.type === "spec")).toBe(false);
  });

  test.each([
    ["auth", new Error("Could not resolve authentication method. Expected either apiKey or authToken to be set.")],
    ["rate_limit", new Anthropic.RateLimitError(429, {}, "slow down", new Headers())],
    ["network", new Anthropic.APIConnectionError({ message: "offline" })],
    ["refusal", new ChatTurnError("refusal", "declined")],
    ["step_limit", new ChatTurnError("step_limit", "too many steps")],
  ])("maps a %s failure to an error event", async (kind, error) => {
    const events = await turn(session(new FakeModel([[{ throw: error }]])), "go");
    const last = events.at(-1)!;
    expect(last).toMatchObject({ type: "error", kind });
    if (kind === "auth") {
      expect((last as { message: string }).message).toContain("ant auth login");
      expect((last as { message: string }).message).toContain("ANTHROPIC_API_KEY");
    }
  });

  test("edits made before a failure are kept and the history stays usable", async () => {
    const model = new FakeModel([
      [
        { tool: { name: "write_spec", input: { text: "nodes:\n  a: { service: aws-s3 }\n" } } },
        { throw: new Anthropic.APIConnectionError({ message: "offline" }) },
      ],
      [{ text: "Back." }],
    ]);
    const s = session(model);
    const events = await turn(s, "rewrite");
    expect(events.map((e) => e.type)).toEqual(["tool", "spec", "error"]);
    await turn(s, "continue");
    // user, tool_use, tool_result, then the next user message.
    expect(model.seen[1]!.map((m) => m.role)).toEqual(["user", "assistant", "user", "user"]);
    expect(s.messages()[1]!.error?.kind).toBe("network");
  });

  test("stop ends a running turn with a stopped error and refuses overlapping turns", async () => {
    const s = session(new FakeModel([[{ text: "Thinking" }, { waitForAbort: true }]]));
    const events: ChatEvent[] = [];
    const running = s.turn("go", SPEC, (e) => events.push(e));
    expect(s.running).toBe(true);
    await expect(s.turn("again", SPEC, () => {})).rejects.toThrow(/already running/);
    s.stop();
    await running;
    expect(s.running).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "error", kind: "stopped" });
  });

  test("reset clears the conversation", async () => {
    const s = session(new FakeModel([[{ text: "Hi." }]]));
    await turn(s, "hello");
    s.reset();
    expect(s.messages()).toEqual([]);
  });

  test("the system prompt embeds the spec format document", () => {
    expect(SYSTEM_PROMPT).toContain("# Diagram spec format");
    expect(SYSTEM_PROMPT).toContain("read_spec");
  });
});
