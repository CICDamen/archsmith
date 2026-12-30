import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { describe, expect, test } from "vitest";
import { FakeModel } from "./fake-model.js";
import { ChatSession, ChatTurnError, closeInterruptedTurn, SYSTEM_PROMPT, type ChatEvent, type ChatModel } from "../src/cli/chat.js";

const SPEC = "title: T\nnodes:\n  api: { service: aws-lambda }\n";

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
    ["auth", new Anthropic.CredentialsError("Could not resolve authentication method.")],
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
    // user, tool_use, tool_result, the note on how the turn ended, then the next user message.
    expect(model.seen[1]!.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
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

  test("stop reports a stopped turn when the model ends it with a normal result", async () => {
    const s = session(new FakeModel([[{ text: "Checking the catalog" }, { returnOnAbort: true }]]));
    const events: ChatEvent[] = [];
    const running = s.turn("go", SPEC, (e) => events.push(e));
    s.stop();
    await running;
    expect(events.at(-1)).toMatchObject({ type: "error", kind: "stopped" });
    expect(s.messages()[1]!.error?.kind).toBe("stopped");
  });

  test("a stop during a tool call closes the call so the history stays valid", () => {
    const pending: BetaMessageParam[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read_spec", input: {} }] },
    ];
    closeInterruptedTurn(pending, "Half a", "Stopped.");
    expect(pending.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(JSON.stringify(pending[2])).toContain('"tool_use_id":"t1"');
    expect(JSON.stringify(pending[3])).toContain("Half a");
  });

  test("a reset during a turn keeps the old turn out of the new conversation", async () => {
    const model = new FakeModel([[{ text: "Thinking" }, { waitForAbort: true }], [{ text: "Fresh." }]]);
    const s = session(model);
    const running = s.turn("old", SPEC, () => {});
    s.reset();
    await running;
    await turn(s, "new");
    expect(model.seen[1]).toEqual([{ role: "user", content: "new" }]);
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

  test("a model chosen between turns runs the next turn and keeps the history", async () => {
    const model = new FakeModel([[{ text: "Added a cache." }], [{ text: "Moved it." }]]);
    const s = session(model);
    expect(s.currentModel).toBe("claude-opus-5-6");
    await turn(s, "add a cache");
    s.setModel("claude-haiku-5-5");
    await turn(s, "move the node you just added");
    expect(model.models).toEqual(["claude-opus-5-6", "claude-haiku-5-5"]);
    expect(model.seen[1]!.slice(0, model.seen[0]!.length)).toEqual(model.seen[0]);
    expect(s.messages().filter((m) => m.role === "assistant").map((m) => m.model)).toEqual(["claude-opus-5-6", "claude-haiku-5-5"]);
  });

  test("the model can't change during a turn, and an unknown model is refused", async () => {
    const s = session(new FakeModel([[{ waitForAbort: true }]]));
    const running = s.turn("go", SPEC, () => {});
    expect(() => s.setModel("claude-haiku-5-5")).toThrow(/already running/);
    s.stop();
    await running;
    expect(() => s.setModel("gpt-4")).toThrow(/unknown model/);
    expect(s.currentModel).toBe("claude-opus-5-6");
  });

  test("new chat keeps the chosen model, and the session starts on the given one", async () => {
    const s = new ChatSession({ model: new FakeModel([]), initial: "claude-fable-5-2", getCatalogs: () => [], sourceName: "x" });
    expect(s.currentModel).toBe("claude-fable-5-2");
    s.setModel("claude-sonnet-5-6");
    s.reset();
    expect(s.currentModel).toBe("claude-sonnet-5-6");
  });

  test("a model the account can't use is reported by name, and the spec is untouched", async () => {
    const notFound = Anthropic.APIError.generate(
      404,
      { type: "error", error: { type: "not_found_error", message: "model: claude-fable-5-2" } },
      undefined,
      new Headers(),
    );
    const retention = Anthropic.APIError.generate(
      400,
      { type: "error", error: { type: "invalid_request_error", message: "This model requires 30-day data retention." } },
      undefined,
      new Headers(),
    );
    const s = session(new FakeModel([[{ throw: notFound }], [{ throw: retention }]]));
    s.setModel("claude-fable-5-2");
    const first = await turn(s, "restructure it");
    expect(first.some((e) => e.type === "spec")).toBe(false);
    expect(first.at(-1)).toMatchObject({ type: "error", kind: "model_unavailable" });
    expect((first.at(-1) as { message: string }).message).toMatch(/^Claude Fable 5\.2 isn't available for this account .*Pick another model/);
    s.setModel("claude-opus-5-6");
    expect((await turn(s, "again")).at(-1)).toMatchObject({ type: "error", kind: "model_unavailable" });
  });

  test("other bad requests stay generic API errors", async () => {
    const bad = Anthropic.APIError.generate(
      400,
      { type: "error", error: { type: "invalid_request_error", message: "messages: text content blocks must be non-empty" } },
      undefined,
      new Headers(),
    );
    const events = await turn(session(new FakeModel([[{ throw: bad }]])), "x");
    expect(events.at(-1)).toMatchObject({ type: "error", kind: "other" });
  });
});
