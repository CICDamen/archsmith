import { createHash } from "node:crypto";
import { readFileSync, watch, type FSWatcher } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { ChatSession, SdkChatModel, type ChatEvent, type ChatModel } from "./chat.js";
import { chatModelList } from "./chat-models.js";
import { catalogIcons, iconReaderFor, writeAtomic } from "./files.js";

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

  const chat = new ChatSession({
    model: options.chatModel ?? new SdkChatModel(),
    ...chatModelList(options.chatModelId),
    getCatalogs: () =>
      catalogPaths.map((p, i) => ({ text: readOrNull(p) ?? "", name: options.catalogPaths[i]!, readIcon: iconReaderFor(p) })),
    sourceName: options.specPath,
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
    return {
      messages: chat.messages(),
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
    if (asset || ["/api/state", "/api/spec", "/api/events", "/api/chat", "/api/chat/stop", "/api/chat/model"].includes(path)) {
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
