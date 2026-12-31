import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCatalog, type CatalogEntry, type CatalogFilter } from "../catalog/catalog.js";
import { searchCatalog, type SearchOptions } from "../catalog/search.js";
import { formatDiagnostic, type Diagnostic } from "../diagnostics.js";
import { renderSpec } from "../index.js";
import { AgentSdkChatModel, AgentSdkLessonProposer } from "./agent-chat.js";
import { SdkChatModel, type ChatModel } from "./chat.js";
import { readCatalogs, readText, writeAtomic } from "./files.js";
import { SdkLessonProposer, type LessonProposer } from "./lessons.js";
import { isLoopbackAddress, startStudioServer, type StudioServer } from "./studio-server.js";

/** The bundled studio page, next to the built CLI (dist/cli -> dist/studio). */
const STUDIO_ASSETS = fileURLToPath(new URL("../studio/", import.meta.url));

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

/** `checkout.arch.yaml` -> `checkout.drawio`, next to the spec. */
export function defaultOutputPath(specFile: string): string {
  const name = basename(specFile).replace(/\.(ya?ml)$/i, "").replace(/\.arch$/i, "");
  return join(dirname(specFile), `${name}.drawio`);
}

function report(io: Io, diagnostics: readonly Diagnostic[]): number {
  for (const d of diagnostics) io.err(`${formatDiagnostic(d)}\n`);
  return 1;
}

export async function runRender(specFile: string, opts: { output?: string; catalog: string[] }, io: Io): Promise<number> {
  const spec = readText(specFile, "spec");
  const catalogs = readCatalogs(opts.catalog);
  const readErrors = [...("error" in spec ? [spec.error] : []), ...catalogs.errors];
  if (readErrors.length > 0 || "error" in spec) return report(io, readErrors);

  const res = await renderSpec(spec.text, { catalogs: catalogs.sources, sourceName: specFile });
  if (!res.ok) return report(io, res.diagnostics);

  if (opts.output === "-") {
    io.out(res.value);
    return 0;
  }
  const output = opts.output ?? defaultOutputPath(specFile);
  try {
    writeAtomic(output, res.value);
  } catch (e) {
    return report(io, [{ path: "", source: output, message: `cannot write drawing: ${(e as Error).message}` }]);
  }
  io.err(`wrote ${output}\n`);
  return 0;
}

type CatalogRow = { id: string; kind: string; vendor: string; role: string; name: string };

function printRows(rows: CatalogRow[], json: boolean | undefined, io: Io): void {
  if (json) {
    io.out(`${JSON.stringify(rows, null, 2)}\n`);
    return;
  }
  const columns = ["id", "kind", "vendor", "role", "name"] as const;
  const widths = columns.map((c) => Math.max(c.length, ...rows.map((r) => r[c].length)));
  const line = (cells: string[]) => `${cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]!))).join("  ")}\n`;
  io.out(line(columns.map((c) => c.toUpperCase())));
  for (const r of rows) io.out(line(columns.map((c) => r[c])));
}

const toRow = (e: CatalogEntry): CatalogRow => ({ id: e.id, kind: e.kind, vendor: e.vendor, role: e.role, name: e.name });

export function runCatalogList(
  opts: { vendor?: string; role?: string; kind?: string; json?: boolean; all?: boolean; catalog: string[] },
  io: Io,
): number {
  const catalogs = readCatalogs(opts.catalog);
  if (catalogs.errors.length > 0) return report(io, catalogs.errors);
  const catalog = loadCatalog(catalogs.sources);
  if (!catalog.ok) return report(io, catalog.diagnostics);

  const filter: CatalogFilter = opts.all ? {} : { origins: ["builtin", "user"] };
  if (opts.vendor !== undefined) filter.vendor = opts.vendor;
  if (opts.role !== undefined) filter.role = opts.role;
  if (opts.kind !== undefined) filter.kind = opts.kind;
  const rows = catalog.value.list(filter).map(toRow);

  if (rows.length === 0 && !opts.json) {
    io.err(`no catalog entries match${opts.all ? "" : "; add --all to include the vendor icon packs, or try archsmith catalog search"}\n`);
    return 0;
  }
  printRows(rows, opts.json, io);
  return 0;
}

export function runCatalogSearch(
  words: string[],
  opts: { vendor?: string; kind?: string; limit?: string | number; json?: boolean; catalog: string[] },
  io: Io,
): number {
  const limit = Number(opts.limit ?? 20);
  if (!Number.isInteger(limit) || limit < 1) {
    io.err(`--limit must be a whole number above 0, not "${opts.limit}"\n`);
    return 1;
  }
  const catalogs = readCatalogs(opts.catalog);
  if (catalogs.errors.length > 0) return report(io, catalogs.errors);
  const catalog = loadCatalog(catalogs.sources);
  if (!catalog.ok) return report(io, catalog.diagnostics);

  const options: SearchOptions = { limit };
  if (opts.vendor !== undefined) options.vendor = opts.vendor;
  if (opts.kind !== undefined) options.kind = opts.kind;
  const rows = searchCatalog(catalog.value, words.join(" "), options).map(toRow);
  if (rows.length === 0) {
    if (opts.json) io.out("[]\n");
    io.err("no catalog entries match\n");
    return 1;
  }
  printRows(rows, opts.json, io);
  return 0;
}

export interface StudioDeps {
  /** Opens a URL in the default browser. */
  openUrl?: (url: string, io: Io) => void;
  /** Resolves when the studio should stop (by default on SIGINT or SIGTERM). */
  stopSignal?: Promise<void>;
  /** Called once the server listens, with its URL. */
  onListening?: (url: string) => void;
  /** The backend behind the chat; by default Claude (see defaultChatModel). */
  chatModel?: ChatModel;
  /** The backend behind "Learn from feedback"; by default the chat's (see defaultLessonProposer). */
  lessonProposer?: LessonProposer;
}

/** Opens a URL with the platform's opener; a failure only prints a note, since the URL is already shown. */
export function openInBrowser(url: string, io: Io): void {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  const note = () => io.err(`could not open a browser; open ${url} yourself\n`);
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", note);
    child.unref();
  } catch {
    note();
  }
}

function untilSignal(): Promise<void> {
  return new Promise((resolve) => {
    const stop = () => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      resolve();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });
}

/** A bare host name: letters, digits, dots and hyphens. */
const HOST_NAME = /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/;

export interface StudioOptions {
  catalog: string[];
  port: string | number;
  open: boolean;
  feedbackDir?: string;
  /** The listen address; 127.0.0.1 by default. */
  host?: string;
  /** Host names to serve besides the loopback names. */
  allowedHost?: string[];
}

/**
 * Starts the studio for a spec file, or for a directory of specs (workspace mode).
 * ARCHSMITH_ALLOWED_HOSTS adds comma-separated names to --allowed-host.
 * ARCHSMITH_USERNAME and ARCHSMITH_PASSWORD, set together, turn on the sign-in page.
 */
export async function runStudio(target: string, opts: StudioOptions, io: Io, deps: StudioDeps = {}, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const port = Number(opts.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return report(io, [{ path: "", message: `invalid port "${opts.port}"; use a number from 0 to 65535` }]);
  }
  const errors: Diagnostic[] = [];
  for (const file of opts.catalog) {
    if (!existsSync(file)) errors.push({ path: "", source: file, message: "cannot read catalog file: file not found" });
  }
  const allowedHosts = [...(opts.allowedHost ?? []), ...(env.ARCHSMITH_ALLOWED_HOSTS ?? "").split(",")].map((h) => h.trim()).filter((h) => h !== "");
  for (const name of allowedHosts) {
    if (!HOST_NAME.test(name)) {
      errors.push({ path: "", source: name, message: "not a host name; give a host name such as archsmith.example.com to --allowed-host" });
    }
  }
  const username = env.ARCHSMITH_USERNAME ?? "";
  const password = env.ARCHSMITH_PASSWORD ?? "";
  if ((username === "") !== (password === "")) {
    errors.push({ path: "", message: "set both ARCHSMITH_USERNAME and ARCHSMITH_PASSWORD to turn on sign-in, or neither" });
  }
  const login = username !== "" && password !== "" ? { username, password } : undefined;
  const workspace = existsSync(target) && statSync(target).isDirectory();
  const specDir = workspace ? resolve(target) : dirname(resolve(target));
  if (!workspace && (!existsSync(specDir) || !statSync(specDir).isDirectory())) {
    errors.push({ path: "", source: target, message: `the spec's directory ${specDir} does not exist` });
  }
  const feedbackDir = resolve(opts.feedbackDir ?? join(specDir, ".archsmith"));
  if (existsSync(feedbackDir) && !statSync(feedbackDir).isDirectory()) {
    errors.push({ path: "", source: opts.feedbackDir ?? feedbackDir, message: "the feedback directory is a file; give a directory with --feedback-dir" });
  }
  if (errors.length > 0) return report(io, errors);

  const chatModel = deps.chatModel ?? defaultChatModel(env);
  let server: StudioServer;
  try {
    server = await startStudioServer({
      ...(workspace ? { workspaceDir: specDir } : { specPath: target }),
      catalogPaths: opts.catalog,
      port,
      host: opts.host,
      allowedHosts,
      assetsDir: STUDIO_ASSETS,
      chatModel,
      chatModelId: env.ARCHSMITH_MODEL,
      feedbackDir,
      lessonProposer: deps.lessonProposer ?? defaultLessonProposer(env),
      login,
    });
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    const message =
      err.code === "EADDRINUSE"
        ? `port ${port} is already in use; pick another with --port`
        : `cannot start the studio: ${err.message}`;
    return report(io, [{ path: "", message }]);
  }

  // Listen for the stop signal before printing the URL, so a signal sent once the URL shows always stops cleanly.
  const stop = deps.stopSignal ?? untilSignal();
  const local = isLoopbackAddress(server.host);
  io.out(`archsmith studio for ${target}\n${local ? server.url : `listening on ${server.host}:${server.port}`}\n`);
  if (chatModel instanceof AgentSdkChatModel) io.out("Chat: Claude subscription, through Claude Code\n");
  if (login) io.out(`Sign-in: required, as ${login.username}\n`);
  deps.onListening?.(server.url);
  if (opts.open && local) (deps.openUrl ?? openInBrowser)(server.url, io);
  await stop;
  await server.close();
  return 0;
}

/**
 * With CLAUDE_CODE_OAUTH_TOKEN set, the chat runs through Claude Code on the
 * Claude subscription; otherwise it calls the Claude API with the SDK's credentials.
 */
export function defaultChatModel(env: NodeJS.ProcessEnv): ChatModel {
  return env.CLAUDE_CODE_OAUTH_TOKEN ? new AgentSdkChatModel({ env }) : new SdkChatModel();
}

/** "Learn from feedback" runs on the same backend as the chat. */
export function defaultLessonProposer(env: NodeJS.ProcessEnv): LessonProposer {
  return env.CLAUDE_CODE_OAUTH_TOKEN ? new AgentSdkLessonProposer({ env }) : new SdkLessonProposer();
}
