import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ChatEvent, DisplayMessage } from "../src/cli/chat.js";
import { startStudioServer, type StudioServer } from "../src/cli/studio-server.js";
import { FakeModel, type Step } from "./fake-model.js";

const ASSETS = join(import.meta.dirname, "../dist/studio");
const SPEC = "title: T\nnodes:\n  api: { service: aws-lambda }\n";

let dir: string;
let server: StudioServer | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "archsmith-chat-"));
  writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function start(turns: Step[][], chatModelId?: string) {
  const model = new FakeModel(turns);
  server = await startStudioServer({
    specPath: join(dir, "spec.arch.yaml"),
    catalogPaths: [],
    port: 0,
    assetsDir: ASSETS,
    chatModel: model,
    chatModelId,
  });
  return model;
}

type Res = { status: number; body: string };

function raw(path: string, opts: { method?: string; host?: string; body?: string; type?: string } = {}, onData?: (chunk: string) => void) {
  return new Promise<Res>((resolve, reject) => {
    const headers: Record<string, string> = { host: opts.host ?? `127.0.0.1:${server!.port}` };
    if (opts.type) headers["content-type"] = opts.type;
    const req = request({ host: "127.0.0.1", port: server!.port, path, method: opts.method ?? "GET", headers, setHost: false }, (res) => {
      let body = "";
      res.on("data", (c: Buffer) => {
        body += c;
        onData?.(String(c));
      });
      res.on("end", () => resolve({ status: res.statusCode!, body }));
    });
    req.on("error", reject);
    req.end(opts.body);
  });
}

const json = { type: "application/json" };
const send = (message: string, specText = SPEC, onData?: (chunk: string) => void, model?: string) =>
  raw("/api/diagrams/spec.arch.yaml/chat", { method: "POST", body: JSON.stringify({ message, specText, model }), ...json }, onData);

function parseEvents(body: string): ChatEvent[] {
  return body
    .split("\n\n")
    .filter((b) => b.includes("data: "))
    .map((b) => JSON.parse(/^data: (.*)$/m.exec(b)![1]!) as ChatEvent);
}

type ChatState = { messages: DisplayMessage[]; running: boolean; models: { id: string; name: string; note: string }[]; currentModel: string };
const history = async () => JSON.parse((await raw("/api/diagrams/spec.arch.yaml/chat")).body) as ChatState;

describe("studio chat endpoints", () => {
  test("a turn streams tool, spec, text and done events and leaves the file alone", async () => {
    await start([
      [
        { tool: { name: "replace_in_spec", input: { old_text: "aws-lambda", new_text: "aws-rds" } } },
        { text: "Swapped it." },
      ],
    ]);
    const res = await send("swap it");
    expect(res.status).toBe(200);
    const events = parseEvents(res.body);
    expect(events.map((e) => e.type)).toEqual(["tool", "spec", "text", "done"]);
    expect(events[1]).toEqual({ type: "spec", text: SPEC.replace("aws-lambda", "aws-rds") });
    expect(res.body).toMatch(/^event: tool$/m);
    expect(readFileSync(join(dir, "spec.arch.yaml"), "utf8")).toBe(SPEC);
  });

  test("a second turn while one runs gets 409", async () => {
    await start([[{ text: "Working" }, { waitForAbort: true }]]);
    let firstChunk!: () => void;
    const started = new Promise<void>((r) => (firstChunk = r));
    const first = send("one", SPEC, () => firstChunk());
    await started;
    expect((await history()).running).toBe(true);
    expect((await send("two")).status).toBe(409);
    expect((await raw("/api/diagrams/spec.arch.yaml/chat", { method: "DELETE" })).status).toBe(409);
    expect((await raw("/api/diagrams/spec.arch.yaml/chat/stop", { method: "POST", body: "{}", ...json })).status).toBe(204);
    const events = parseEvents((await first).body);
    expect(events.at(-1)).toMatchObject({ type: "error", kind: "stopped" });
    expect((await history()).running).toBe(false);
  });

  test("the conversation survives a reload and DELETE empties it", async () => {
    await start([[{ text: "Hi." }], [{ text: "Again." }]]);
    await send("hello");
    await send("more");
    const { messages } = await history();
    expect(messages.map((m) => m.text)).toEqual(["hello", "Hi.", "more", "Again."]);
    expect((await raw("/api/diagrams/spec.arch.yaml/chat", { method: "DELETE" })).status).toBe(204);
    expect((await history()).messages).toEqual([]);
  });

  test("a foreign Host gets 403 and makes no model call", async () => {
    const model = await start([[{ text: "Hi." }]]);
    const res = await raw("/api/diagrams/spec.arch.yaml/chat", { method: "POST", host: "attacker.example:4321", body: JSON.stringify({ message: "x", specText: "" }), ...json });
    expect(res.status).toBe(403);
    expect(model.seen).toEqual([]);
  });

  test("chat POSTs need JSON and a message", async () => {
    const model = await start([]);
    expect((await raw("/api/diagrams/spec.arch.yaml/chat", { method: "POST", body: "message=x", type: "application/x-www-form-urlencoded" })).status).toBe(415);
    expect((await raw("/api/diagrams/spec.arch.yaml/chat/stop", { method: "POST", body: "" })).status).toBe(415);
    expect((await raw("/api/diagrams/spec.arch.yaml/chat", { method: "POST", body: JSON.stringify({ message: " ", specText: "" }), ...json })).status).toBe(400);
    expect((await raw("/api/diagrams/spec.arch.yaml/chat", { method: "POST", body: "{", ...json })).status).toBe(400);
    expect((await raw("/api/diagrams/spec.arch.yaml/chat", { method: "PUT" })).status).toBe(405);
    expect(model.seen).toEqual([]);
  });

  test("a turn runs on the model it names, and the choice and per-reply models survive a reload", async () => {
    const model = await start([[{ text: "Hi." }], [{ text: "Again." }]]);
    const before = await history();
    expect(before.currentModel).toBe("claude-opus-5-6");
    expect(before.models.map((m) => m.name)).toEqual(["Claude Opus 5.6", "Claude Sonnet 5.6", "Claude Haiku 5.5", "Claude Fable 5.2"]);
    await send("hello");
    await send("more", SPEC, undefined, "claude-haiku-5-5");
    expect(model.models).toEqual(["claude-opus-5-6", "claude-haiku-5-5"]);
    const after = await history();
    expect(after.currentModel).toBe("claude-haiku-5-5");
    expect(after.messages.filter((m) => m.role === "assistant").map((m) => m.model)).toEqual(["claude-opus-5-6", "claude-haiku-5-5"]);
  });

  test("an unknown model gets 400 and no model call", async () => {
    const model = await start([[{ text: "Hi." }]]);
    const res = await send("hello", SPEC, undefined, "gpt-4");
    expect(res.status).toBe(400);
    expect(model.seen).toEqual([]);
    expect((await history()).currentModel).toBe("claude-opus-5-6");
  });

  test("ARCHSMITH_MODEL outside the list starts the chat and joins the menu", async () => {
    await start([], "claude-opus-5-5");
    const { currentModel, models } = await history();
    expect(currentModel).toBe("claude-opus-5-5");
    expect(models.map((m) => m.id)).toContain("claude-opus-5-5");
    expect(models).toHaveLength(5);
  });

  test("PUT /api/chat/model saves the choice for the next turns, and is refused mid-turn", async () => {
    const model = await start([[{ text: "Working" }, { waitForAbort: true }], [{ text: "Hi." }]]);
    const put = (m: string) => raw("/api/chat/model", { method: "PUT", body: JSON.stringify({ model: m }), ...json });
    expect((await put("claude-fable-5-2")).status).toBe(204);
    expect((await history()).currentModel).toBe("claude-fable-5-2");
    expect((await put("gpt-4")).status).toBe(400);
    expect((await raw("/api/chat/model", { method: "PUT", body: "model=x", type: "text/plain" })).status).toBe(415);

    let firstChunk!: () => void;
    const started = new Promise<void>((r) => (firstChunk = r));
    const first = send("one", SPEC, () => firstChunk());
    await started;
    expect((await put("claude-haiku-5-5")).status).toBe(409);
    await raw("/api/diagrams/spec.arch.yaml/chat/stop", { method: "POST", body: "{}", ...json });
    await first;
    await send("two");
    expect(model.models).toEqual(["claude-fable-5-2", "claude-fable-5-2"]);
  });
});
