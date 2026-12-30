import { describe, expect, test } from "vitest";
import { ChatController, EventStreamParser, TurnRejected, type ChatDeps, type ChatMessage, type ChatModelOption } from "../studio/chat-controller.js";

const MODELS: ChatModelOption[] = [
  { id: "claude-opus-5-6", name: "Claude Opus 5.6", note: "" },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", note: "" },
];

const ev = (data: object) => `event: ${(data as { type: string }).type}\ndata: ${JSON.stringify(data)}\n\n`;

/** A chat controller over a recorded response body, delivered in the given chunks. */
function setup(
  chunks: string[] | (() => Promise<AsyncIterable<string>>),
  saved: ChatMessage[] = [],
  setModel: (id: string) => Promise<void> = async () => {},
) {
  const log: string[] = [];
  const models: (string | undefined)[] = [];
  const specs: { text: string; turn: number }[] = [];
  let resets = 0;
  let stops = 0;
  const deps: ChatDeps = {
    sendTurn: async (message, specText, model) => {
      log.push(`send:${message}:${specText}`);
      models.push(model);
      if (typeof chunks === "function") return chunks();
      return (async function* () {
        yield* chunks;
      })();
    },
    stop: async () => void stops++,
    load: async () => ({ messages: saved, running: false, models: MODELS, currentModel: "claude-opus-5-6" }),
    setModel,
    reset: async () => void resets++,
    getSpecText: () => "SPEC",
    onTurnStart: (turn) => log.push(`start:${turn}`),
    onSpec: (text, turn) => specs.push({ text, turn }),
    onTurnEnd: (turn) => log.push(`end:${turn}`),
    onChange: () => {},
  };
  const chat = new ChatController(deps);
  return { chat, log, specs, models, counts: () => ({ resets, stops }) };
}

describe("event stream parser", () => {
  test("joins events split across chunks, in any place", () => {
    const stream = ev({ type: "text", text: "Hel" }) + ev({ type: "text", text: "lo" }) + ev({ type: "done", stopReason: "end_turn" });
    for (let cut = 1; cut < stream.length; cut += 7) {
      const parser = new EventStreamParser();
      const events = [...parser.push(stream.slice(0, cut)), ...parser.push(stream.slice(cut))];
      expect(events.map((e) => e.type)).toEqual(["text", "text", "done"]);
    }
  });

  test("handles CRLF line ends, comments and junk", () => {
    const parser = new EventStreamParser();
    const events = parser.push(': hello\r\n\r\nevent: text\r\ndata: {"type":"text","text":"a"}\r\n\r\ndata: {nope\n\n');
    expect(events).toEqual([{ type: "text", text: "a" }]);
  });
});

describe("chat controller", () => {
  test("a turn streams text and tools into one reply and passes spec edits on", async () => {
    const { chat, log, specs } = setup([
      ev({ type: "tool", name: "read_spec", label: "Reading spec" }),
      ev({ type: "tool", name: "replace_in_spec", label: "Editing spec" }) + ev({ type: "spec", text: "S1" }).slice(0, 10),
      ev({ type: "spec", text: "S1" }).slice(10) + ev({ type: "text", text: "Done" }),
      ev({ type: "text", text: "." }) + ev({ type: "done", stopReason: "end_turn" }),
    ]);
    await chat.send("  add a queue ");
    expect(log).toEqual(["start:1", "send:add a queue:SPEC", "end:1"]);
    expect(specs).toEqual([{ text: "S1", turn: 1 }]);
    expect(chat.state.messages).toEqual([
      { role: "user", text: "add a queue", tools: [] },
      { role: "assistant", text: "Done.", tools: ["Reading spec", "Editing spec"] },
    ]);
    expect(chat.state.running).toBe(false);
  });

  test("an error event is shown on the reply", async () => {
    const { chat } = setup([ev({ type: "error", kind: "auth", message: "run ant auth login" })]);
    await chat.send("hi");
    expect(chat.state.messages[1]!.error).toEqual({ kind: "auth", message: "run ant auth login" });
  });

  test("a stopped turn keeps its partial text and edits", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { chat, specs, counts } = setup(async () =>
      (async function* () {
        yield ev({ type: "spec", text: "S1" }) + ev({ type: "text", text: "Work" });
        await gate;
        yield ev({ type: "error", kind: "stopped", message: "Stopped." });
      })(),
    );
    const turn = chat.send("go");
    await new Promise((r) => setTimeout(r, 0));
    expect(chat.state.running).toBe(true);
    await chat.send("ignored while running");
    await chat.stop();
    expect(chat.state.stopping).toBe(true);
    expect(counts().stops).toBe(1);
    release();
    await turn;
    expect(chat.state.messages).toHaveLength(2);
    expect(chat.state.messages[1]).toMatchObject({ text: "Work", error: { kind: "stopped" } });
    expect(specs).toEqual([{ text: "S1", turn: 1 }]);
    expect(chat.state.stopping).toBe(false);
  });

  test("a stream that ends without done or error reports a lost connection", async () => {
    const { chat } = setup([ev({ type: "text", text: "Half" })]);
    await chat.send("go");
    expect(chat.state.messages[1]!.error?.kind).toBe("network");
  });

  test("a refused turn shows the server's reason", async () => {
    const { chat, log } = setup(async () => {
      throw new TurnRejected(409, "Claude is already working on a turn.");
    });
    await chat.send("go");
    expect(chat.state.messages[1]!.error).toEqual({ kind: "other", message: "Claude is already working on a turn." });
    expect(log.at(-1)).toBe("end:1");
  });

  test("restore shows the saved conversation and new chat empties it", async () => {
    const saved: ChatMessage[] = [
      { role: "user", text: "hello", tools: [] },
      { role: "assistant", text: "Hi.", tools: [] },
    ];
    const { chat, counts } = setup([ev({ type: "done", stopReason: "end_turn" })], saved);
    await chat.restore();
    expect(chat.state.messages).toEqual(saved);
    await chat.send("again");
    expect(chat.state.messages).toHaveLength(4);
    await chat.newChat();
    expect(chat.state.messages).toEqual([]);
    expect(counts().resets).toBe(1);
  });

  test("turn ids increase so each turn's edits group separately", async () => {
    const { chat, specs } = setup([ev({ type: "spec", text: "S" }) + ev({ type: "done", stopReason: "end_turn" })]);
    await chat.send("one");
    await chat.send("two");
    expect(specs.map((s) => s.turn)).toEqual([1, 2]);
  });

  test("restore loads the models and the current choice, and a turn sends and labels its model", async () => {
    const { chat, models } = setup([ev({ type: "done", stopReason: "end_turn" })]);
    await chat.restore();
    expect(chat.state.models).toEqual(MODELS);
    expect(chat.state.model).toBe("claude-opus-5-6");
    await chat.send("hi");
    expect(models).toEqual(["claude-opus-5-6"]);
    expect(chat.state.messages[1]!.model).toBe("claude-opus-5-6");
  });

  test("selecting a model saves it, and the next turn runs on it", async () => {
    const saved: string[] = [];
    const { chat, models } = setup([ev({ type: "done", stopReason: "end_turn" })], [], async (id) => void saved.push(id));
    await chat.restore();
    await chat.selectModel("claude-haiku-5-5");
    await chat.selectModel("gpt-4");
    expect(saved).toEqual(["claude-haiku-5-5"]);
    expect(chat.state.model).toBe("claude-haiku-5-5");
    await chat.send("rename it");
    expect(models).toEqual(["claude-haiku-5-5"]);
  });

  test("the model can't change during a turn, and a failed save keeps the old choice", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { chat } = setup(
      async () =>
        (async function* () {
          await gate;
          yield ev({ type: "done", stopReason: "end_turn" });
        })(),
      [],
      async () => {
        throw new Error("409");
      },
    );
    await chat.restore();
    const turn = chat.send("go");
    await chat.selectModel("claude-haiku-5-5");
    expect(chat.state.model).toBe("claude-opus-5-6");
    release();
    await turn;
    await chat.selectModel("claude-haiku-5-5");
    expect(chat.state.model).toBe("claude-opus-5-6");
  });

  test("a finished turn takes the server's turn id, so its reply can be rated", async () => {
    const { chat } = setup([ev({ type: "text", text: "Hi" }) + ev({ type: "done", stopReason: "end_turn", turnId: "abc123" })]);
    await chat.send("hello");
    expect(chat.state.messages[1]).toMatchObject({ role: "assistant", turnId: "abc123" });
  });

  test("a failed turn keeps its turn id", async () => {
    const { chat } = setup([ev({ type: "error", kind: "stopped", message: "Stopped.", turnId: "t1" })]);
    await chat.send("hello");
    expect(chat.state.messages[1]).toMatchObject({ turnId: "t1", error: { kind: "stopped" } });
  });
});
