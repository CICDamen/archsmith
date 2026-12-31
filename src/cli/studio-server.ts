import { createHash } from "node:crypto";
import { readFileSync, watch, type FSWatcher } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { EXAMPLE_SPEC } from "../spec/example.js";
import { ChatSession, ChatTurnError, SdkChatModel, type ChatEvent, type ChatModel } from "./chat.js";
import { chatModelList } from "./chat-models.js";
import { diagramKey, snapshotOf } from "./feedback.js";
import { SESSION_COOKIE, StudioAuth, type StudioLogin } from "./studio-auth.js";
import { FEEDBACK_ID, FEEDBACK_TAGS, FeedbackStore, type FeedbackTag, type NewFeedback } from "./feedback-store.js";
import { catalogIcons, iconReaderFor, writeAtomic } from "./files.js";
import { diagramFileName, Workspace, type DiagramEntry } from "./workspace.js";
import { MAX_RATINGS_PER_RUN, SdkLessonProposer, type LessonProposer, type ProposedLesson, type RatingForLearning } from "./lessons.js";

export interface StudioServerOptions {
  /** The spec file to edit. It need not exist yet. Give this or `workspaceDir`. */
  specPath?: string;
  /** A directory whose `*.arch.yaml` files are the diagrams to edit. */
  workspaceDir?: string;
  /** User catalog files, in the order they apply. */
  catalogPaths: readonly string[];
  /** Port to listen on; 0 picks a free one. */
  port: number;
  /** Address to listen on; defaults to 127.0.0.1. */
  host?: string;
  /** Host names accepted in the Host header besides localhost and loopback addresses. */
  allowedHosts?: readonly string[];
  /** Directory holding the bundled page (index.html, studio.js, studio.css). */
  assetsDir: string;
  /** How long a burst of file events must be quiet before the file is re-read. */
  settleMs?: number;
  /** The backend behind the chat. Defaults to Claude through the SDK. */
  chatModel?: ChatModel;
  /** The model the chat starts on (ARCHSMITH_MODEL); defaults to Claude Opus 5.6. */
  chatModelId?: string;
  /** Where ratings and lessons are kept; defaults to `.archsmith` next to the spec or in the workspace. */
  feedbackDir?: string;
  /** The backend behind "Learn from feedback". Defaults to Claude through the SDK. */
  lessonProposer?: LessonProposer;
  /** The account that must sign in before anything but the sign-in page is served. Without it, there is no sign-in. */
  login?: StudioLogin;
}

export interface StudioServer {
  readonly port: number;
  /** The address the server listens on. */
  readonly host: string;
  readonly url: string;
  close(): Promise<void>;
}

/** What `GET /api/diagrams/:name/state` returns. */
export interface StudioState {
  spec: { path: string; text: string | null; version: string };
  /** Each catalog file's text, and the icon files it names as base64 by path, since the page can't read files. */
  catalogs: { name: string; text: string; icons: Record<string, string> }[];
}

export const MISSING_VERSION = "missing";
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_COMMENT_CHARS = 4000;

/** Host names that always reach the studio: the machine itself. */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** The host name of a Host header, lowercased and without its port. */
export function hostName(header: string): string {
  const host = header.trim().toLowerCase();
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  const colon = host.lastIndexOf(":");
  return colon >= 0 ? host.slice(0, colon) : host;
}

export function isLoopbackAddress(address: string): boolean {
  return address === "localhost" || address === "::1" || /^127\.\d+\.\d+\.\d+$/.test(address);
}

const ASSETS: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/studio.js": { file: "studio.js", type: "text/javascript; charset=utf-8" },
  "/studio.css": { file: "studio.css", type: "text/css; charset=utf-8" },
  "/manifest.webmanifest": { file: "manifest.webmanifest", type: "application/manifest+json" },
  "/icons/logo.svg": { file: "icons/logo.svg", type: "image/svg+xml" },
  "/icons/favicon.svg": { file: "icons/favicon.svg", type: "image/svg+xml" },
  "/icons/favicon-32.png": { file: "icons/favicon-32.png", type: "image/png" },
  "/icons/apple-touch-icon.png": { file: "icons/apple-touch-icon.png", type: "image/png" },
  "/icons/icon-192.png": { file: "icons/icon-192.png", type: "image/png" },
  "/icons/icon-512.png": { file: "icons/icon-512.png", type: "image/png" },
  "/icons/icon-maskable-512.png": { file: "icons/icon-maskable-512.png", type: "image/png" },
};

/** What the sign-in page needs without a session: its stylesheet, icons and the app manifest, which browsers fetch without cookies. */
const PUBLIC_ASSETS = new Set(Object.keys(ASSETS).filter((p) => p === "/studio.css" || p === "/manifest.webmanifest" || p.startsWith("/icons/")));

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A same-site path to return to after signing in, or `/`. */
function returnPath(next: string | null | undefined): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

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


/** Starts the studio's server. Rejects if it cannot listen, e.g. with `EADDRINUSE`. */
export async function startStudioServer(options: StudioServerOptions): Promise<StudioServer> {
  if (!options.specPath === !options.workspaceDir) throw new Error("give either specPath or workspaceDir");
  const workspace = options.specPath ? Workspace.file(options.specPath) : Workspace.directory(options.workspaceDir!);
  const catalogPaths = options.catalogPaths.map((p) => resolve(p));
  const settleMs = options.settleMs ?? 100;
  const listenHost = options.host ?? "127.0.0.1";
  const allowed = new Set([...LOOPBACK_HOSTS, ...(options.allowedHosts ?? []).map((h) => h.toLowerCase())]);

  /** How a diagram is named to the user and in diagnostics: the spec path as given, or the file name. */
  const sourceNameOf = (name: string) => (options.specPath ?? name);

  // The last version the studio read or wrote of each file, so its own saves are not reported as outside changes.
  const known = new Map<string, string>();
  for (const d of workspace.list()) {
    const path = workspace.pathOf(d.name)!;
    known.set(path, versionOf(readOrNull(path)));
  }
  for (const p of catalogPaths) known.set(p, versionOf(readOrNull(p)));
  let listing = listingKey(workspace.list());

  const clients = new Set<ServerResponse>();

  function broadcast(event: "spec" | "catalog" | "diagrams", data: unknown): void {
    const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) client.write(message);
  }

  function allowedHost(header: string | undefined): boolean {
    return header !== undefined && allowed.has(hostName(header));
  }

  function catalogState(): StudioState["catalogs"] {
    return catalogPaths.map((p, i) => {
      const text = readOrNull(p) ?? "";
      return { name: options.catalogPaths[i]!, text, icons: catalogIcons(p, text) };
    });
  }

  function state(name: string, path: string): StudioState {
    const text = readOrNull(path);
    return { spec: { path: sourceNameOf(name), text, version: versionOf(text) }, catalogs: catalogState() };
  }

  const store = new FeedbackStore(resolve(options.feedbackDir ?? join(workspace.dir, ".archsmith")));
  const auth = options.login ? new StudioAuth(options.login, store.dir) : undefined;
  const proposer = options.lessonProposer ?? new SdkLessonProposer();
  const catalogSources = () =>
    catalogPaths.map((p, i) => ({ text: readOrNull(p) ?? "", name: options.catalogPaths[i]!, readIcon: iconReaderFor(p) }));

  // One conversation per diagram, made when first needed. The model choice is the studio's, shared by all.
  const chatModel = options.chatModel ?? new SdkChatModel();
  const modelList = chatModelList(options.chatModelId);
  let currentModel = modelList.initial;
  const sessions = new Map<string, ChatSession>();
  /** The diagram whose chat turn is running; one turn runs at a time across the studio. */
  let busy: string | null = null;

  function sessionFor(name: string): ChatSession {
    let session = sessions.get(name);
    if (!session) {
      session = new ChatSession({
        model: chatModel,
        models: modelList.models,
        initial: currentModel,
        getCatalogs: catalogSources,
        sourceName: sourceNameOf(name),
        getLessons: () => store.lessons(),
      });
      sessions.set(name, session);
    }
    return session;
  }

  async function chatTurn(name: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    const { message, specText, model } = body;
    if (typeof message !== "string" || message.trim() === "" || typeof specText !== "string") {
      sendText(res, 400, "expected { message: non-empty string, specText: string, model?: string }");
      return;
    }
    if (model !== undefined && (typeof model !== "string" || !modelList.models.some((m) => m.id === model))) {
      sendText(res, 400, `unknown model; expected one of ${modelList.models.map((m) => m.id).join(", ")}`);
      return;
    }
    if (busy !== null) {
      sendText(res, 409, busy === name ? "Claude is already working on a turn, maybe in another tab." : `Claude is busy with ${busy}. Try again when that turn ends.`);
      return;
    }
    const chat = sessionFor(name);
    if (model !== undefined) setModel(model);
    busy = name;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    // A page that goes away mid-turn stops the turn rather than leaving it running unseen.
    res.on("close", () => {
      if (!res.writableEnded) chat.stop();
    });
    const emit = (event: ChatEvent) => {
      if (!res.writableEnded) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    try {
      await chat.turn(message, specText, emit);
    } finally {
      busy = null;
      res.end();
    }
  }

  function setModel(id: string): void {
    currentModel = id;
    for (const session of sessions.values()) session.setModel(id);
  }

  async function chatSetModel(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    const { model } = body;
    if (typeof model !== "string" || !modelList.models.some((m) => m.id === model)) {
      sendText(res, 400, `unknown model; expected one of ${modelList.models.map((m) => m.id).join(", ")}`);
      return;
    }
    if (busy !== null) {
      sendText(res, 409, "the model can't change while a chat turn runs");
      return;
    }
    setModel(model);
    res.writeHead(204).end();
  }

  function chatState(name: string) {
    const ratings = store.byKey();
    const chat = sessions.get(name);
    return {
      messages: (chat?.messages() ?? []).map((m) => {
        const rating = m.turnId ? ratings.get(`turn:${m.turnId}`)?.rating : undefined;
        return rating ? { ...m, rating } : m;
      }),
      running: busy === name,
      busy,
      models: modelList.models.map(({ id, name, note }) => ({ id, name, note })),
      currentModel,
    };
  }

  async function chatStop(name: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!(await readJson(req, res))) return;
    sessions.get(name)?.stop();
    res.writeHead(204).end();
  }

  function chatReset(name: string, res: ServerResponse): void {
    if (busy === name) {
      sendText(res, 409, "stop the running chat turn first");
      return;
    }
    sessions.get(name)?.reset();
    res.writeHead(204).end();
  }

  /** Finds a finished turn in any diagram's conversation. */
  function findTurn(turnId: string): { name: string; turn: NonNullable<ReturnType<ChatSession["turnRecord"]>> } | undefined {
    for (const [name, session] of sessions) {
      const turn = session.turnRecord(turnId);
      if (turn) return { name, turn };
    }
    return undefined;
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
      const name = body.diagram ?? (workspace.mode === "file" ? workspace.list()[0]!.name : undefined);
      if (typeof name !== "string" || !workspace.pathOf(name)) return sendText(res, 400, "expected diagram: the file name of the diagram being rated");
      const snap = await snapshotOf(specText, catalogSources(), sourceNameOf(name));
      elementIds = snap.elements;
      input = {
        rating,
        subject,
        specFile: sourceNameOf(name),
        key: diagramKey(specText),
        spec: specText,
        ...(snap.drawio !== undefined ? { drawio: snap.drawio } : {}),
        catalogIds: snap.catalogIds,
        archsmithVersion: snap.archsmithVersion,
      };
    } else if (subject === "turn") {
      const { turnId } = body;
      const found = typeof turnId === "string" ? findTurn(turnId) : undefined;
      if (!found) return sendText(res, 404, "no finished chat turn with that id");
      const { name, turn } = found;
      const snap = await snapshotOf(turn.specAfter, catalogSources(), sourceNameOf(name));
      const before = await snapshotOf(turn.specBefore, catalogSources(), sourceNameOf(name));
      elementIds = [...new Set([...snap.elements, ...before.elements])];
      input = {
        rating,
        subject,
        specFile: sourceNameOf(name),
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
    const model = modelList.models.find((m) => m.id === currentModel)!;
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

  async function saveSpec(path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    const { text, baseVersion } = body;
    if (typeof text !== "string" || typeof baseVersion !== "string") {
      sendText(res, 400, "expected { text: string, baseVersion: string }");
      return;
    }
    const current = versionOf(readOrNull(path));
    if (current !== baseVersion) {
      sendJson(res, 409, { version: current });
      return;
    }
    try {
      writeAtomic(path, text);
    } catch (e) {
      sendText(res, 500, `cannot write spec: ${(e as Error).message}`);
      return;
    }
    const version = versionOf(text);
    known.set(path, version);
    sendJson(res, 200, { version });
  }

  function diagramsState() {
    return { mode: workspace.mode, diagrams: workspace.list() };
  }

  async function createDiagram(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req, res);
    if (!body) return;
    if (workspace.mode === "file") return sendText(res, 405, "a single-file studio can't create diagrams; start it with a directory");
    if (typeof body.name !== "string") return sendText(res, 400, "expected { name: string }");
    const made = workspace.create(body.name, EXAMPLE_SPEC);
    if (!made.ok) {
      if (made.error === "exists") return sendText(res, 409, `${diagramFileName(body.name)} already exists; pick another name`);
      return sendText(res, 400, "Give the diagram a name with letters or digits.");
    }
    known.set(workspace.pathOf(made.entry.name)!, versionOf(EXAMPLE_SPEC));
    listChanged();
    sendJson(res, 201, made.entry);
  }

  function deleteDiagram(name: string, res: ServerResponse): void {
    if (workspace.mode === "file") return sendText(res, 405, "a single-file studio can't delete its spec");
    if (busy === name) return sendText(res, 409, "stop the running chat turn first");
    const path = workspace.pathOf(name)!;
    workspace.delete(name);
    known.delete(path);
    sessions.delete(name);
    listChanged();
    res.writeHead(204).end();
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

  function loginPage(res: ServerResponse, status: number, next: string, error = "", username = ""): void {
    let page: string;
    try {
      page = readFileSync(join(options.assetsDir, "login.html"), "utf8");
    } catch {
      return sendText(res, 500, `studio page not built: login.html is missing from ${options.assetsDir}`);
    }
    page = page.replace("{{next}}", escapeHtml(next)).replace("{{username}}", escapeHtml(username)).replace("{{errorHidden}}", error ? "" : " hidden").replace("{{error}}", escapeHtml(error));
    res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(page);
  }

  /** The session cookie's attributes; Secure when the request came in over HTTPS through a proxy. */
  function cookieAttributes(req: IncomingMessage, maxAge: number): string {
    const https = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]!.trim() === "https";
    return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${https ? "; Secure" : ""}`;
  }

  /** True when a form post comes from a page of the studio itself, or names no origin. */
  function sameOrigin(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      return new URL(origin).host.toLowerCase() === (req.headers.host ?? "").toLowerCase();
    } catch {
      return false;
    }
  }

  async function signIn(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!auth) return void res.writeHead(303, { location: "/" }).end();
    if (!sameOrigin(req)) return sendText(res, 403, "sign in from the studio's own page");
    if (!(req.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded")) return sendText(res, 415, "expected a form post");
    const form = new URLSearchParams(await readBody(req));
    const next = returnPath(form.get("next"));
    const wait = auth.retryAfter();
    if (wait > 0) {
      res.setHeader("retry-after", String(wait));
      return loginPage(res, 429, next, `Too many failed attempts. Try again in ${Math.ceil(wait / 60)} minutes.`, form.get("username") ?? "");
    }
    const session = auth.signIn(form.get("username") ?? "", form.get("password") ?? "");
    if (!session) return loginPage(res, 401, next, "That username and password don't match.", form.get("username") ?? "");
    res.writeHead(303, { location: next, "set-cookie": `${SESSION_COOKIE}=${session}; ${cookieAttributes(req, auth.maxAgeSeconds)}`, "cache-control": "no-store" });
    res.end();
  }

  function signOut(req: IncomingMessage, res: ServerResponse): void {
    if (!sameOrigin(req)) return sendText(res, 403, "sign out from the studio's own page");
    res.writeHead(303, { location: auth ? "/login" : "/", "set-cookie": `${SESSION_COOKIE}=; ${cookieAttributes(req, 0)}`, "cache-control": "no-store" });
    res.end();
  }

  /** Answers a request that needs a session but has none: pages go to the sign-in page, the API answers 401. */
  function needSession(req: IncomingMessage, res: ServerResponse, path: string): void {
    if (req.method === "GET" && (path === "/" || path === "/index.html")) {
      const url = new URL(req.url ?? "/", "http://localhost");
      const next = url.pathname + url.search;
      res.writeHead(303, { location: next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`, "cache-control": "no-store" });
      return void res.end();
    }
    sendText(res, 401, "sign in first");
  }

  /** Routes under `/api/diagrams/:name`. */
  function diagramRoute(name: string, sub: string, method: string, req: IncomingMessage, res: ServerResponse, fail: (e: unknown) => void): void {
    const path = workspace.pathOf(name);
    if (!path) return sendText(res, 404, "no such diagram");
    if (sub === "" && method === "DELETE") return deleteDiagram(name, res);
    if (sub === "/state" && method === "GET") return sendJson(res, 200, state(name, path));
    if (sub === "/spec" && method === "PUT") return void saveSpec(path, req, res).catch(fail);
    if (sub === "/chat" && method === "POST") return void chatTurn(name, req, res).catch(fail);
    if (sub === "/chat" && method === "GET") return sendJson(res, 200, chatState(name));
    if (sub === "/chat" && method === "DELETE") return chatReset(name, res);
    if (sub === "/chat/stop" && method === "POST") return void chatStop(name, req, res).catch(fail);
    if (["", "/state", "/spec", "/chat", "/chat/stop"].includes(sub)) return sendText(res, 405, "method not allowed");
    sendText(res, 404, "not found");
  }

  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const method = req.method ?? "GET";
    // Probes reach the pod by IP address, so the health check comes before the host check. It reveals nothing.
    if (path === "/healthz" && method === "GET") return sendText(res, 200, "ok");
    if (!allowedHost(req.headers.host)) {
      sendText(res, 403, "forbidden host");
      return;
    }
    const fail = (e: unknown) => {
      if (res.headersSent) res.end();
      else sendText(res, 500, (e as Error).message);
    };
    if (path === "/login" && method === "GET") {
      const next = returnPath(new URL(req.url ?? "/", "http://localhost").searchParams.get("next"));
      if (!auth || auth.hasSession(req.headers.cookie)) return void res.writeHead(303, { location: next }).end();
      return loginPage(res, 200, next);
    }
    if (path === "/login" && method === "POST") return void signIn(req, res).catch(fail);
    if (path === "/logout" && method === "POST") return signOut(req, res);
    const asset = ASSETS[path];
    if (asset && method === "GET" && PUBLIC_ASSETS.has(path)) return serveAsset(res, asset);
    if (auth && !auth.hasSession(req.headers.cookie)) return needSession(req, res, path);
    if (path === "/api/session" && method === "GET") return sendJson(res, 200, { signIn: auth !== undefined });
    if (asset && method === "GET") return serveAsset(res, asset);
    if (path === "/api/events" && method === "GET") return events(req, res);
    if (path === "/api/diagrams" && method === "GET") return sendJson(res, 200, diagramsState());
    if (path === "/api/diagrams" && method === "POST") return void createDiagram(req, res).catch(fail);
    const diagram = /^\/api\/diagrams\/([^/]+)(\/.*)?$/.exec(path);
    if (diagram) {
      let name: string;
      try {
        name = decodeURIComponent(diagram[1]!);
      } catch {
        return sendText(res, 404, "no such diagram");
      }
      return diagramRoute(name, diagram[2] ?? "", method, req, res, fail);
    }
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
    const routes = ["/healthz", "/login", "/logout", "/api/session", "/api/events", "/api/diagrams", "/api/chat/model", "/api/feedback", "/api/lessons", "/api/lessons/propose", "/api/lessons/decide"];
    if (asset || routes.includes(path)) {
      sendText(res, 405, "method not allowed");
      return;
    }
    sendText(res, 404, "not found");
  });

  /** Tells pages the diagram list changed, if it did. */
  function listChanged(): void {
    if (workspace.mode === "file") return;
    const next = listingKey(workspace.list());
    if (next === listing) return;
    listing = next;
    broadcast("diagrams", {});
  }

  /** Re-reads the diagrams after file events: reports new, removed and retitled diagrams, and changed content. */
  function rescan(): void {
    for (const d of workspace.list()) {
      const path = workspace.pathOf(d.name);
      if (!path) continue;
      let version: string;
      try {
        version = versionOf(readOrNull(path));
      } catch {
        continue;
      }
      if (known.get(path) === version) continue;
      const seen = known.has(path);
      known.set(path, version);
      if (seen || workspace.mode === "file") broadcast("spec", { diagram: d.name, version });
    }
    listChanged();
  }

  // Watch directories rather than files: editors and git often save by renaming a
  // new file over the old one, which ends a watch on the old file.
  const timers = new Map<string, NodeJS.Timeout>();
  function debounce(key: string, fn: () => void): void {
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        fn();
      }, settleMs),
    );
  }

  function recheckCatalog(file: string): void {
    debounce(file, () => {
      let version: string;
      try {
        version = versionOf(readOrNull(file));
      } catch {
        return;
      }
      if (known.get(file) === version) return;
      known.set(file, version);
      broadcast("catalog", { name: options.catalogPaths[catalogPaths.indexOf(file)] });
    });
  }

  const specFile = options.specPath ? basename(resolve(options.specPath)) : undefined;
  const byDir = new Map<string, string[]>();
  for (const file of catalogPaths) {
    const dir = dirname(file);
    byDir.set(dir, [...(byDir.get(dir) ?? []), file]);
  }
  if (!byDir.has(workspace.dir)) byDir.set(workspace.dir, []);
  const watchers: FSWatcher[] = [];
  try {
    for (const [dir, files] of byDir) {
      watchers.push(
        watch(dir, (_event, filename) => {
          const changed = filename?.toString();
          for (const file of files) {
            if (!changed || basename(file) === changed) recheckCatalog(file);
          }
          if (dir === workspace.dir && (!changed || !specFile || changed === specFile)) debounce("\0diagrams", rescan);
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
      server.listen(options.port, listenHost, () => {
        server.off("error", reject);
        resolveListen();
      });
    });
  } catch (e) {
    for (const w of watchers) w.close();
    throw e;
  }
  const port = (server.address() as AddressInfo).port;

  return {
    port,
    host: listenHost,
    url: `http://${isLoopbackAddress(listenHost) ? "127.0.0.1" : listenHost}:${port}/`,
    close: () =>
      new Promise<void>((resolveClose) => {
        for (const w of watchers) w.close();
        for (const t of timers.values()) clearTimeout(t);
        for (const session of sessions.values()) session.stop();
        for (const client of clients) client.end();
        server.close(() => resolveClose());
        server.closeAllConnections();
      }),
  };
}

/** What makes two diagram listings differ for the page: names and titles, not modification times. */
function listingKey(list: readonly DiagramEntry[]): string {
  return JSON.stringify(list.map((d) => [d.name, d.title]).sort());
}
