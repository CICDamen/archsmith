import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ChatTurnError, type DisplayMessage } from "../src/cli/chat.js";
import type { FeedbackRecord } from "../src/cli/feedback-store.js";
import type { LessonProposer, ProposedLesson } from "../src/cli/lessons.js";
import { startStudioServer, type StudioServer } from "../src/cli/studio-server.js";
import { FakeModel, type Step } from "./fake-model.js";

const ASSETS = join(import.meta.dirname, "../dist/studio");
const SPEC = "title: T\nnodes:\n  api: { service: aws-lambda }\n  db: { service: aws-rds }\nflows:\n  - { from: api, to: db }\n";

let dir: string;
let servers: StudioServer[] = [];
let server: StudioServer;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "archsmith-feedback-server-"));
  writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
});
afterEach(async () => {
  for (const s of servers) await s.close();
  servers = [];
  rmSync(dir, { recursive: true, force: true });
});

class FakeProposer implements LessonProposer {
  calls: Parameters<LessonProposer["propose"]>[0][] = [];
  constructor(private readonly answers: (ProposedLesson[] | Error)[] = []) {}
  async propose(args: Parameters<LessonProposer["propose"]>[0]) {
    this.calls.push(args);
    const answer = this.answers.shift() ?? [];
    if (answer instanceof Error) throw answer;
    return answer;
  }
}

async function start(opts: { turns?: Step[][]; proposer?: LessonProposer; feedbackDir?: string; specPath?: string } = {}) {
  const model = new FakeModel(opts.turns ?? []);
  server = await startStudioServer({
    specPath: opts.specPath ?? join(dir, "spec.arch.yaml"),
    catalogPaths: [],
    port: 0,
    assetsDir: ASSETS,
    chatModel: model,
    lessonProposer: opts.proposer ?? new FakeProposer(),
    ...(opts.feedbackDir ? { feedbackDir: opts.feedbackDir } : {}),
  });
  servers.push(server);
  return model;
}

function raw(path: string, opts: { method?: string; host?: string; body?: unknown; type?: string } = {}, target = server) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const headers: Record<string, string> = { host: opts.host ?? `127.0.0.1:${target.port}` };
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    if (body !== undefined) headers["content-type"] = opts.type ?? "application/json";
    const req = request({ host: "127.0.0.1", port: target.port, path, method: opts.method ?? "GET", headers, setHost: false }, (res) => {
      let text = "";
      res.on("data", (c: Buffer) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode!, body: text }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

const post = (path: string, body: unknown, target = server) => raw(path, { method: "POST", body }, target);
const rate = async (body: Record<string, unknown>, target = server) => {
  const res = await post("/api/feedback", body, target);
  expect(res.status, res.body).toBe(200);
  return JSON.parse(res.body) as FeedbackRecord;
};
const list = async (target = server) => (JSON.parse((await raw("/api/feedback", {}, target)).body) as { records: FeedbackRecord[] }).records;
const chatMessages = async () => (JSON.parse((await raw("/api/diagrams/spec.arch.yaml/chat")).body) as { messages: (DisplayMessage & { rating?: string })[] }).messages;

describe("rating a diagram", () => {
  test("stores a good rating with its snapshots under .archsmith next to the spec", async () => {
    await start();
    const r = await rate({ subject: "diagram", specText: SPEC, rating: "good" });
    expect(r).toMatchObject({ rating: "good", subject: "diagram", specFile: join(dir, "spec.arch.yaml"), catalogIds: ["aws-lambda", "aws-rds"] });
    expect(readFileSync(join(dir, ".archsmith", r.files.spec), "utf8")).toBe(SPEC);
    expect(readFileSync(join(dir, "spec.arch.yaml"), "utf8")).toBe(SPEC);
  });

  test("rates unsaved editor text without touching the spec file", async () => {
    await start();
    const unsaved = SPEC.replace("aws-rds", "aws-dynamodb");
    const r = await rate({ subject: "diagram", specText: unsaved, rating: "good" });
    expect(readFileSync(join(dir, ".archsmith", r.files.spec), "utf8")).toBe(unsaved);
    expect(readFileSync(join(dir, "spec.arch.yaml"), "utf8")).toBe(SPEC);
  });

  test("the stored .drawio is byte-identical to archsmith render of the golden example", async () => {
    const examples = join(import.meta.dirname, "../examples");
    await start();
    const spec = readFileSync(join(examples, "cloud-deployment.arch.yaml"), "utf8");
    const r = await rate({ subject: "diagram", specText: spec, rating: "good" });
    expect(readFileSync(join(dir, ".archsmith", r.files.drawio!), "utf8")).toBe(readFileSync(join(examples, "cloud-deployment.drawio"), "utf8"));
  });

  test("a bad rating keeps its details, and rating the same text again replaces it", async () => {
    await start();
    await rate({ subject: "diagram", specText: SPEC, rating: "good" });
    const r = await rate({ subject: "diagram", specText: SPEC, rating: "bad", comment: " the queue should sit between API and DB ", tags: ["flows"], elements: ["db", "api->db"] });
    expect(r).toMatchObject({ comment: "the queue should sit between API and DB", tags: ["flows"], elements: ["db", "api->db"] });
    expect((await list()).map((x) => x.id)).toEqual([r.id]);
  });

  test.each([
    [{ rating: "meh" }, 'rating must be "good" or "bad"'],
    [{ tags: ["colours"] }, "tags must be a list of"],
    [{ elements: ["nope"] }, "unknown element ids: nope"],
    [{ subject: "page" }, 'subject must be "diagram" or "turn"'],
  ])("refuses %o", async (fields, message) => {
    await start();
    const res = await post("/api/feedback", { subject: "diagram", specText: SPEC, rating: "bad", ...fields });
    expect(res.status).toBe(400);
    expect(res.body).toContain(message);
    expect(existsSync(join(dir, ".archsmith"))).toBe(false);
  });

  test("local-only rules: another host is refused and plain text isn't accepted", async () => {
    await start();
    expect((await raw("/api/feedback", { method: "POST", host: "attacker.example:4321", body: { subject: "diagram", specText: SPEC, rating: "bad" } })).status).toBe(403);
    expect((await raw("/api/feedback", { method: "POST", type: "text/plain", body: { subject: "diagram", specText: SPEC, rating: "bad" } })).status).toBe(415);
    expect((await raw("/api/lessons", { method: "PUT", type: "text/plain", body: { text: "x" } })).status).toBe(415);
    expect(existsSync(join(dir, ".archsmith"))).toBe(false);
  });
});

describe("rating a chat turn", () => {
  const edit: Step[] = [{ tool: { name: "replace_in_spec", input: { old_text: "aws-rds", new_text: "aws-dynamodb" } } }, { text: "Switched to DynamoDB." }];

  test("stores the message, reply, model and the spec before and after", async () => {
    await start({ turns: [edit] });
    await post("/api/diagrams/spec.arch.yaml/chat", { message: "use dynamodb", specText: SPEC });
    const turnId = (await chatMessages())[1]!.turnId!;
    const r = await rate({ subject: "turn", turnId, rating: "bad", comment: "keep RDS" });
    expect(r).toMatchObject({ subject: "turn", key: `turn:${turnId}`, message: "use dynamodb", reply: "Switched to DynamoDB.", model: "claude-opus-5-6" });
    expect(readFileSync(join(dir, ".archsmith", r.files.before!), "utf8")).toBe(SPEC);
    expect(readFileSync(join(dir, ".archsmith", r.files.spec), "utf8")).toBe(SPEC.replace("aws-rds", "aws-dynamodb"));
    expect((await raw(`/api/feedback/${r.id}/before`)).body).toBe(SPEC);
  });

  test("the saved rating shows in the chat, and flipping it replaces it", async () => {
    await start({ turns: [edit] });
    await post("/api/diagrams/spec.arch.yaml/chat", { message: "use dynamodb", specText: SPEC });
    const turnId = (await chatMessages())[1]!.turnId!;
    await rate({ subject: "turn", turnId, rating: "good" });
    await rate({ subject: "turn", turnId, rating: "bad" });
    expect((await chatMessages())[1]!.rating).toBe("bad");
    expect(await list()).toHaveLength(1);
  });

  test("an unknown turn is not found", async () => {
    await start();
    expect((await post("/api/feedback", { subject: "turn", turnId: "nope", rating: "good" })).status).toBe(404);
  });
});

describe("feedback list", () => {
  test("lists newest first, serves a stored spec and deletes a rating with its files", async () => {
    await start();
    const a = await rate({ subject: "diagram", specText: SPEC, rating: "good" });
    const b = await rate({ subject: "diagram", specText: `${SPEC}# v2\n`, rating: "bad" });
    expect((await list()).map((r) => r.id)).toEqual([b.id, a.id]);
    expect((await raw(`/api/feedback/${a.id}/spec`)).body).toBe(SPEC);
    expect((await raw(`/api/feedback/${a.id}/before`)).status).toBe(404);
    expect((await raw(`/api/feedback/${a.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await list()).map((r) => r.id)).toEqual([b.id]);
    expect(existsSync(join(dir, ".archsmith", a.files.spec))).toBe(false);
    expect((await raw(`/api/feedback/${a.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await raw("/api/feedback/..%2Fx/spec")).status).toBe(404);
  });

  test("--feedback-dir is shared by studios for different specs and kept across restarts", async () => {
    const shared = join(dir, "shared");
    writeFileSync(join(dir, "other.arch.yaml"), SPEC);
    await start({ feedbackDir: shared });
    const first = server;
    await start({ feedbackDir: shared, specPath: join(dir, "other.arch.yaml") });
    const second = server;
    await rate({ subject: "diagram", specText: SPEC, rating: "good" }, first);
    await rate({ subject: "diagram", specText: `${SPEC}# other\n`, rating: "bad" }, second);
    expect((await list(first)).map((r) => r.specFile).sort()).toEqual([join(dir, "other.arch.yaml"), join(dir, "spec.arch.yaml")]);
    await first.close();
    servers = servers.filter((s) => s !== first);
    await start({ feedbackDir: shared });
    expect(await list()).toHaveLength(2);
    expect(existsSync(join(dir, ".archsmith"))).toBe(false);
  });
});

describe("lessons", () => {
  test("round-trip, pick up edits on disk, and reach the next chat turn", async () => {
    const model = await start({ turns: [[{ text: "a" }], [{ text: "b" }]] });
    expect(JSON.parse((await raw("/api/lessons")).body)).toEqual({ text: "" });
    expect((await raw("/api/lessons", { method: "PUT", body: { text: "- Keep ids\n" } })).status).toBe(204);
    await post("/api/diagrams/spec.arch.yaml/chat", { message: "one", specText: SPEC });
    writeFileSync(join(dir, ".archsmith", "lessons.md"), "- Keep ids\n- Label flows\n");
    expect(JSON.parse((await raw("/api/lessons")).body).text).toBe("- Keep ids\n- Label flows\n");
    await post("/api/diagrams/spec.arch.yaml/chat", { message: "two", specText: SPEC });
    expect(model.lessons).toEqual(["- Keep ids\n", "- Keep ids\n- Label flows\n"]);
  });
});

describe("learn from feedback", () => {
  test("with nothing new, says so without a model call", async () => {
    const proposer = new FakeProposer();
    await start({ proposer });
    expect(JSON.parse((await post("/api/lessons/propose", {})).body)).toEqual({ status: "nothing_new" });
    expect(proposer.calls).toHaveLength(0);
  });

  test("proposes from new ratings, and edit-then-accept writes the edited lesson", async () => {
    const proposer = new FakeProposer([[{ text: "Put data stores in a Storage group", ratingIds: [] }, { text: "Label flows", ratingIds: [] }]]);
    await start({ proposer });
    const r = await rate({ subject: "diagram", specText: SPEC, rating: "bad", comment: "storage is scattered" });
    const run = JSON.parse((await post("/api/lessons/propose", {})).body);
    expect(run).toMatchObject({ status: "proposed", ratingIds: [r.id], more: 0 });
    expect(proposer.calls[0]!.ratings[0]).toMatchObject({ record: { id: r.id }, spec: SPEC });
    expect(existsSync(join(dir, ".archsmith", "lessons.md"))).toBe(false);

    expect((await post("/api/lessons/decide", { runId: run.runId, decisions: [{ index: 0, accept: true }] })).status).toBe(400);
    const done = await post("/api/lessons/decide", { runId: run.runId, decisions: [{ index: 0, accept: true, text: "Group data stores under Storage" }, { index: 1, accept: false }] });
    expect(JSON.parse(done.body)).toEqual({ lessons: "- Group data stores under Storage\n" });
    expect(JSON.parse((await post("/api/lessons/propose", {})).body)).toEqual({ status: "nothing_new" });
  });

  test("rejecting every proposal leaves the lessons alone and marks the ratings seen", async () => {
    await start({ proposer: new FakeProposer([[{ text: "x", ratingIds: [] }]]) });
    await rate({ subject: "diagram", specText: SPEC, rating: "bad" });
    const run = JSON.parse((await post("/api/lessons/propose", {})).body);
    await post("/api/lessons/decide", { runId: run.runId, decisions: [{ index: 0, accept: false }] });
    expect(JSON.parse((await raw("/api/lessons")).body).text).toBe("");
    expect(JSON.parse((await post("/api/lessons/propose", {})).body)).toEqual({ status: "nothing_new" });
  });

  test("without credentials it shows the auth help and marks nothing seen", async () => {
    const proposer = new FakeProposer([new ChatTurnError("auth", "No Claude credentials found. To use the chat, run `ant auth login`."), []]);
    await start({ proposer });
    await rate({ subject: "diagram", specText: SPEC, rating: "bad" });
    const res = await post("/api/lessons/propose", {});
    expect(res.status).toBe(502);
    expect(JSON.parse(res.body)).toEqual({ status: "error", error: { kind: "auth", message: expect.stringContaining("ant auth login") } });
    expect(JSON.parse((await post("/api/lessons/propose", {})).body).status).toBe("no_lessons");
  });

  test("a stale run can't be decided", async () => {
    await start();
    expect((await post("/api/lessons/decide", { runId: "old", decisions: [] })).status).toBe(409);
  });
});

describe("feedback in a workspace", () => {
  async function startWorkspace(turns: Step[][] = []) {
    writeFileSync(join(dir, "other.arch.yaml"), SPEC);
    const model = new FakeModel(turns);
    server = await startStudioServer({ workspaceDir: dir, catalogPaths: [], port: 0, assetsDir: ASSETS, chatModel: model, lessonProposer: new FakeProposer() });
    servers.push(server);
    return model;
  }

  test("a diagram rating names its diagram, and a turn rating finds its turn on any diagram", async () => {
    await startWorkspace([[{ text: "Done." }]]);
    const d = await rate({ subject: "diagram", diagram: "other.arch.yaml", specText: SPEC, rating: "good" });
    expect(d.specFile).toBe("other.arch.yaml");
    expect(readFileSync(join(dir, ".archsmith", d.files.spec), "utf8")).toBe(SPEC);
    expect((await post("/api/feedback", { subject: "diagram", diagram: "missing.arch.yaml", specText: SPEC, rating: "good" })).status).toBe(400);
    await post("/api/diagrams/other.arch.yaml/chat", { message: "hi", specText: SPEC });
    const messages = JSON.parse((await raw("/api/diagrams/other.arch.yaml/chat")).body).messages as DisplayMessage[];
    const t = await rate({ subject: "turn", turnId: messages[1]!.turnId!, rating: "bad" });
    expect(t.specFile).toBe("other.arch.yaml");
  });

  test("a lesson saved while on one diagram reaches a turn on another", async () => {
    const model = await startWorkspace([[{ text: "a" }]]);
    expect((await raw("/api/lessons", { method: "PUT", body: { text: "- Label flows\n" } })).status).toBe(204);
    await post("/api/diagrams/other.arch.yaml/chat", { message: "one", specText: SPEC });
    expect(model.lessons).toEqual(["- Label flows\n"]);
    expect(existsSync(join(dir, ".archsmith", "lessons.md"))).toBe(true);
  });

  test("a rating keeps its snapshots after its diagram is deleted", async () => {
    await startWorkspace();
    const r = await rate({ subject: "diagram", diagram: "other.arch.yaml", specText: SPEC, rating: "bad", comment: "too busy" });
    expect((await raw("/api/diagrams/other.arch.yaml", { method: "DELETE" })).status).toBe(204);
    expect(existsSync(join(dir, "other.arch.yaml"))).toBe(false);
    expect((await list()).map((x) => x.id)).toEqual([r.id]);
    expect((await raw(`/api/feedback/${r.id}/spec`)).body).toBe(SPEC);
  });
});
