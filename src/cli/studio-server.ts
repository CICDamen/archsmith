import { createHash } from "node:crypto";
import { readFileSync, watch, type FSWatcher } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { ChatSession, ChatTurnError, SdkChatModel, type ChatEvent, type ChatModel } from "./chat.js";
import { chatModelList } from "./chat-models.js";
import { diagramKey, snapshotOf } from "./feedback.js";
import { FEEDBACK_ID, FEEDBACK_TAGS, FeedbackStore, type FeedbackTag, type NewFeedback } from "./feedback-store.js";
import { catalogIcons, iconReaderFor, writeAtomic } from "./files.js";
import { MAX_RATINGS_PER_RUN, SdkLessonProposer, type LessonProposer, type ProposedLesson, type RatingForLearning } from "./lessons.js";

export interface StudioServerOptions {
  /** The spec file to edit. It need not exist yet. */
  specPath: string;
  /** User catalog files, in the order they apply. */
  catalogPaths: readonly string[];
  /** Port to listen on; 0 picks a free one. */
  port: number;
  /** Directory holding the bundled page (index.html, studio.js, studio.css). */
  assetsDir: string;
  /** How long a burst of file events must be quiet before the file is re-read. */
  settleMs?: number;
  /** The backend behind the chat. Defaults to Claude through the SDK. */
  chatModel?: ChatModel;
  /** The model the chat starts on (ARCHSMITH_MODEL); defaults to Claude Opus 5.6. */
  chatModelId?: string;
  /** Where ratings and lessons are kept; defaults to `.archsmith` next to the spec. */
  feedbackDir?: string;
  /** The backend behind "Learn from feedback". Defaults to Claude through the SDK. */
  lessonProposer?: LessonProposer;
}

export interface StudioServer {
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
}

/** What `GET /api/state` returns. */
export interface StudioState {
  spec: { path: string; text: string | null; version: string };
  /** Each catalog file's text, and the icon files it names as base64 by path, since the page can't read files. */
  catalogs: { name: string; text: string; icons: Record<string, string> }[];
}

export const MISSING_VERSION = "missing";
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_COMMENT_CHARS = 4000;

const ASSETS: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/studio.js": { file: "studio.js", type: "text/javascript; charset=utf-8" },
  "/studio.css": { file: "studio.css", type: "text/css; charset=utf-8" },
};

/** A file's version: the SHA-256 of its content, or `missing` when it doesn't exist. */
export function versionOf(text: string | null): string {
  return text === null ? MISSING_VERSION : createHash("sha256").update(text).digest("hex");
}

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

/** Reads a JSON request body, answering 415 or 400 itself and returning undefined when it can't. */
async function readJson(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | undefined> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
    sendText(res, 415, "expected application/json");
    return undefined;
  }
  try {
    const body: unknown = JSON.parse(await readBody(req));
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // Answered below.
  }
  sendText(res, 400, "invalid JSON body");
  return undefined;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** Starts the studio's local server. Rejects if it cannot listen, e.g. with `EADDRINUSE`. */
export async function startStudioServer(options: StudioServerOptions): Promise<StudioServer> {
  const specPath = resolve(options.specPath);
  const catalogPaths = options.catalogPaths.map((p) => resolve(p));
  const settleMs = options.settleMs ?? 100;

  // The version last announced for each watched file, so unchanged content sends no event.
  const known = new Map<string, string>();
  known.set(specPath, versionOf(readOrNull(specPath)));
  for (const p of catalogPaths) known.set(p, versionOf(readOrNull(p)));

  const clients = new Set<ServerResponse>();
  let port = options.port;

  function broadcast(event: "spec" | "catalog", data: unknown): void {
    const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) client.write(message);
  }

  function allowedHost(host: string | undefined): boolean {
    if (!host) return false;
    return [`localhost:${port}`, `127.0.0.1:${port}`].includes(host.toLowerCase());
  }

  function state(): StudioState {
    const text = readOrNull(specPath);
    return {
      spec: { path: options.specPath, text, version: versionOf(text) },
      catalogs: catalogPaths.map((p, i) => {
        const text = readOrNull(p) ?? "";
        return { name: options.catalogPaths[i]!, text, icons: catalogIcons(p, text) };
      }),
    };
  }

  const store = new FeedbackStore(resolve(options.feedbackDir ?? join(dirname(specPath), ".archsmith")));
  const proposer = options.lessonProposer ?? new SdkLessonProposer();
  const catalogSources = () =>
    catalogPaths.map((p, i) => ({ text: readOrNull(p) ?? "", name: options.catalogPaths[i]!, readIcon: iconReaderFor(p) }));

  const chat = new ChatSession({
    model: options.chatModel ?? new SdkChatModel(),
    ...chatModelList(options.chatModelId),
    getCatalogs: catalogSources,
    sourceName: options.specPath,
    getLessons: () => store.lessons(),
  });

  async function chatTurn(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    const { message, specText, model } = body;
    if (typeof message !== "string" || message.trim() === "" || typeof specText !== "string") {
      sendText(res, 400, "expected { message: non-empty string, specText: string, model?: string }");
      return;
    }
    if (model !== undefined && (typeof model !== "string" || !chat.models.some((m) => m.id === model))) {
      sendText(res, 400, `unknown model; expected one of ${chat.models.map((m) => m.id).join(", ")}`);
      return;
    }
    if (chat.running) {
      sendText(res, 409, "a chat turn is already running");
      return;
    }
    if (model !== undefined) chat.setModel(model);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    // A page that goes away mid-turn stops the turn rather than leaving it running unseen.
    res.on("close", () => {
      if (!res.writableEnded) chat.stop();
    });
    const emit = (event: ChatEvent) => {
      if (!res.writableEnded) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    await chat.turn(message, specText, emit);
    res.end();
  }

  async function chatSetModel(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    const { model } = body;
    if (typeof model !== "string" || !chat.models.some((m) => m.id === model)) {
      sendText(res, 400, `unknown model; expected one of ${chat.models.map((m) => m.id).join(", ")}`);
      return;
    }
    if (chat.running) {
      sendText(res, 409, "the model can't change while a chat turn runs");
      return;
    }
    chat.setModel(model);
    res.writeHead(204).end();
  }

  function chatState() {
    const ratings = store.byKey();
    return {
      messages: chat.messages().map((m) => {
        const rating = m.turnId ? ratings.get(`turn:${m.turnId}`)?.rating : undefined;
        return rating ? { ...m, rating } : m;
      }),
      running: chat.running,
      models: chat.models.map(({ id, name, note }) => ({ id, name, note })),
      currentModel: chat.currentModel,
    };
  }

  async function chatStop(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!(await readJson(req, res))) return;
    chat.stop();
    res.writeHead(204).end();
  }

  function chatReset(res: ServerResponse): void {
    if (chat.running) {
      sendText(res, 409, "stop the running chat turn first");
      return;
    }
    chat.reset();
    res.writeHead(204).end();
  }

  /** Checks the optional details of a rating; returns an error message or the details. */
  function ratingDetails(body: Record<string, unknown>, elementIds: readonly string[]): string | Pick<NewFeedback, "comment" | "tags" | "elements"> {
    const { comment, tags, elements } = body;
    const details: Pick<NewFeedback, "comment" | "tags" | "elements"> = {};
    if (comment !== undefined) {
      if (typeof comment !== "string" || comment.length > MAX_COMMENT_CHARS) return `comment must be a string of at most ${MAX_COMMENT_CHARS} characters`;
      if (comment.trim() !== "") details.comment = comment.trim();
    }
    if (tags !== undefined) {
      if (!Array.isArray(tags) || !tags.every((t) => (FEEDBACK_TAGS as readonly unknown[]).includes(t))) {
        return `tags must be a list of ${FEEDBACK_TAGS.join(", ")}`;
      }
      details.tags = [...new Set(tags as FeedbackTag[])];
    }
    if (elements !== undefined) {
      if (!Array.isArray(elements) || !elements.every((e) => typeof e === "string")) return "elements must be a list of ids";
      const unknown = (elements as string[]).filter((e) => !elementIds.includes(e));
      if (unknown.length > 0) return `unknown element ids: ${unknown.join(", ")}`;
      details.elements = [...new Set(elements as string[])];
    }
    return details;
  }

  async function saveFeedback(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    const { subject, rating } = body;
    if (rating !== "good" && rating !== "bad") return sendText(res, 400, 'rating must be "good" or "bad"');
    let input: Omit<NewFeedback, "comment" | "tags" | "elements">;
    let elementIds: string[];
    if (subject === "diagram") {
      const { specText } = body;
      if (typeof specText !== "string" || specText.trim() === "") return sendText(res, 400, "expected specText: the spec being rated");
      const snap = await snapshotOf(specText, catalogSources(), options.specPath);
      elementIds = snap.elements;
      input = {
        rating,
        subject,
        specFile: options.specPath,
        key: diagramKey(specText),
        spec: specText,
        ...(snap.drawio !== undefined ? { drawio: snap.drawio } : {}),
        catalogIds: snap.catalogIds,
        archsmithVersion: snap.archsmithVersion,
      };
    } else if (subject === "turn") {
      const { turnId } = body;
      const turn = typeof turnId === "string" ? chat.turnRecord(turnId) : undefined;
      if (!turn) return sendText(res, 404, "no finished chat turn with that id");
      const snap = await snapshotOf(turn.specAfter, catalogSources(), options.specPath);
      const before = await snapshotOf(turn.specBefore, catalogSources(), options.specPath);
      elementIds = [...new Set([...snap.elements, ...before.elements])];
      input = {
        rating,
        subject,
        specFile: options.specPath,
        key: `turn:${turn.turnId}`,
        spec: turn.specAfter,
        before: turn.specBefore,
        ...(snap.drawio !== undefined ? { drawio: snap.drawio } : {}),
        catalogIds: snap.catalogIds,
        archsmithVersion: snap.archsmithVersion,
        model: turn.model,
        message: turn.message,
        reply: turn.reply,
      };
    } else {
      return sendText(res, 400, 'subject must be "diagram" or "turn"');
    }
    const details = ratingDetails(body, elementIds);
    if (typeof details === "string") return sendText(res, 400, details);
    try {
      sendJson(res, 200, store.save({ ...input, ...details }));
    } catch (e) {
      sendText(res, 500, `cannot save feedback in ${store.dir}: ${(e as Error).message}`);
    }
  }

  // The open "Learn from feedback" run: its proposals wait for the user's decisions.
  let learnRun: { id: string; proposals: ProposedLesson[]; ratingIds: string[] } | undefined;
  let proposing = false;

  async function proposeLessons(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!(await readJson(req, res))) return;
    if (proposing) return sendText(res, 409, "lessons are already being proposed");
    const seen = store.seen();
    const fresh = store.list().filter((r) => !seen.has(r.id));
    if (fresh.length === 0) return sendJson(res, 200, { status: "nothing_new" });
    const batch = fresh.slice(0, MAX_RATINGS_PER_RUN);
    const ratings: RatingForLearning[] = batch.map((record) => {
      const before = store.snapshot(record.id, "before");
      return { record, spec: store.snapshot(record.id, "spec") ?? "", ...(before !== undefined ? { before } : {}) };
    });
    const model = chat.models.find((m) => m.id === chat.currentModel)!;
    proposing = true;
    try {
      const proposals = await proposer.propose({ ratings, lessons: store.lessons(), model });
      const ratingIds = batch.map((r) => r.id);
      if (proposals.length === 0) {
        store.markSeen(ratingIds);
        learnRun = undefined;
        return sendJson(res, 200, { status: "no_lessons", ratingIds, more: fresh.length - batch.length });
      }
      learnRun = { id: randomBytes(6).toString("hex"), proposals, ratingIds };
      sendJson(res, 200, { status: "proposed", runId: learnRun.id, proposals, ratingIds, more: fresh.length - batch.length });
    } catch (e) {
      const error = e instanceof ChatTurnError ? { kind: e.kind, message: e.message } : { kind: "other", message: (e as Error).message };
      sendJson(res, 502, { status: "error", error });
    } finally {
      proposing = false;
    }
  }

  async function decideLessons(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    const { runId, decisions } = body;
    if (!learnRun || runId !== learnRun.id) return sendText(res, 409, "that learn run is no longer open; run Learn from feedback again");
    const run = learnRun;
    if (!Array.isArray(decisions)) return sendText(res, 400, "expected decisions: [{ index, accept, text? }]");
    const accepted = new Map<number, string>();
    const decided = new Set<number>();
    for (const d of decisions as Record<string, unknown>[]) {
      const { index, accept, text } = d ?? {};
      if (typeof index !== "number" || !run.proposals[index] || typeof accept !== "boolean" || (text !== undefined && typeof text !== "string")) {
        return sendText(res, 400, "each decision needs an index of a proposal, accept: boolean and optional text");
      }
      decided.add(index);
      const wording = (typeof text === "string" ? text : run.proposals[index]!.text).trim();
      if (accept && wording !== "") accepted.set(index, wording);
    }
    if (decided.size !== run.proposals.length) return sendText(res, 400, "decide every proposal of the run");
    store.appendLessons([...accepted.entries()].sort((a, b) => a[0] - b[0]).map(([, t]) => t));
    store.markSeen(run.ratingIds);
    learnRun = undefined;
    sendJson(res, 200, { lessons: store.lessons() });
  }

  async function saveLessons(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    if (typeof body.text !== "string") return sendText(res, 400, "expected { text: string }");
    store.saveLessons(body.text);
    res.writeHead(204).end();
  }

  async function saveSpec(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    const { text, baseVersion } = body;
    if (typeof text !== "string" || typeof baseVersion !== "string") {
      sendText(res, 400, "expected { text: string, baseVersion: string }");
      return;
    }
    const current = versionOf(readOrNull(specPath));
    if (current !== baseVersion) {
      sendJson(res, 409, { version: current });
      return;
    }
    try {
      writeAtomic(specPath, text);
    } catch (e) {
      sendText(res, 500, `cannot write spec: ${(e as Error).message}`);
      return;
    }
    const version = versionOf(text);
    known.set(specPath, version);
    sendJson(res, 200, { version });
  }

  function events(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    res.write(": connected\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
  }

  function serveAsset(res: ServerResponse, asset: { file: string; type: string }): void {
    let content: Buffer;
    try {
      content = readFileSync(join(options.assetsDir, asset.file));
    } catch {
      sendText(res, 500, `studio page not built: ${asset.file} is missing from ${options.assetsDir}`);
      return;
    }
    res.writeHead(200, { "content-type": asset.type, "cache-control": "no-store" });
    res.end(content);
  }

  const server = createServer((req, res) => {
    if (!allowedHost(req.headers.host)) {
      sendText(res, 403, "forbidden host");
      return;
    }
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const method = req.method ?? "GET";
    const asset = ASSETS[path];
    if (asset && method === "GET") return serveAsset(res, asset);
    if (path === "/api/state" && method === "GET") return sendJson(res, 200, state());
    if (path === "/api/spec" && method === "PUT") {
      saveSpec(req, res).catch((e: unknown) => sendText(res, 500, (e as Error).message));
      return;
    }
    if (path === "/api/events" && method === "GET") return events(req, res);
    const fail = (e: unknown) => {
      if (res.headersSent) res.end();
      else sendText(res, 500, (e as Error).message);
    };
    if (path === "/api/chat" && method === "POST") return void chatTurn(req, res).catch(fail);
    if (path === "/api/chat" && method === "GET") return sendJson(res, 200, chatState());
    if (path === "/api/chat" && method === "DELETE") return chatReset(res);
    if (path === "/api/chat/stop" && method === "POST") return void chatStop(req, res).catch(fail);
    if (path === "/api/chat/model" && method === "PUT") return void chatSetModel(req, res).catch(fail);
    if (path === "/api/feedback" && method === "POST") return void saveFeedback(req, res).catch(fail);
    if (path === "/api/feedback" && method === "GET") return sendJson(res, 200, { records: store.list(), dir: store.dir });
    const item = /^\/api\/feedback\/([^/]+)(?:\/(spec|before))?$/.exec(path);
    if (item) {
      const id = item[1]!;
      if (!FEEDBACK_ID.test(id)) return sendText(res, 404, "not found");
      if (item[2] && method === "GET") {
        const text = store.snapshot(id, item[2] as "spec" | "before");
        return text === undefined ? sendText(res, 404, "not found") : sendText(res, 200, text);
      }
      if (!item[2] && method === "DELETE") return store.delete(id) ? void res.writeHead(204).end() : sendText(res, 404, "not found");
      return sendText(res, 405, "method not allowed");
    }
    if (path === "/api/lessons" && method === "GET") return sendJson(res, 200, { text: store.lessons() });
    if (path === "/api/lessons" && method === "PUT") return void saveLessons(req, res).catch(fail);
    if (path === "/api/lessons/propose" && method === "POST") return void proposeLessons(req, res).catch(fail);
    if (path === "/api/lessons/decide" && method === "POST") return void decideLessons(req, res).catch(fail);
    const routes = ["/api/state", "/api/spec", "/api/events", "/api/chat", "/api/chat/stop", "/api/chat/model", "/api/feedback", "/api/lessons", "/api/lessons/propose", "/api/lessons/decide"];
    if (asset || routes.includes(path)) {
      sendText(res, 405, "method not allowed");
      return;
    }
    sendText(res, 404, "not found");
  });

  // Watch directories rather than files: editors and git often save by renaming a
  // new file over the old one, which ends a watch on the old file.
  const timers = new Map<string, NodeJS.Timeout>();
  function recheck(file: string): void {
    clearTimeout(timers.get(file));
    timers.set(
      file,
      setTimeout(() => {
        timers.delete(file);
        let version: string;
        try {
          version = versionOf(readOrNull(file));
        } catch {
          return;
        }
        if (known.get(file) === version) return;
        known.set(file, version);
        if (file === specPath) broadcast("spec", { version });
        else broadcast("catalog", { name: options.catalogPaths[catalogPaths.indexOf(file)] });
      }, settleMs),
    );
  }

  const byDir = new Map<string, string[]>();
  for (const file of [specPath, ...catalogPaths]) {
    const dir = dirname(file);
    byDir.set(dir, [...(byDir.get(dir) ?? []), file]);
  }
  const watchers: FSWatcher[] = [];
  try {
    for (const [dir, files] of byDir) {
      watchers.push(
        watch(dir, (_event, filename) => {
          for (const file of files) {
            if (!filename || basename(file) === filename.toString()) recheck(file);
          }
        }),
      );
    }
  } catch (e) {
    for (const w of watchers) w.close();
    throw e;
  }

  try {
    await new Promise<void>((resolveListen, reject) => {
      server.once("error", reject);
      server.listen(options.port, "127.0.0.1", () => {
        server.off("error", reject);
        resolveListen();
      });
    });
  } catch (e) {
    for (const w of watchers) w.close();
    throw e;
  }
  port = (server.address() as AddressInfo).port;

  return {
    port,
    url: `http://127.0.0.1:${port}/`,
    close: () =>
      new Promise<void>((resolveClose) => {
        for (const w of watchers) w.close();
        for (const t of timers.values()) clearTimeout(t);
        chat.stop();
        for (const client of clients) client.end();
        server.close(() => resolveClose());
        server.closeAllConnections();
      }),
  };
}
