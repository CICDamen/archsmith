import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCatalog } from "../catalog/catalog.js";
import { formatDiagnostic, type Diagnostic } from "../diagnostics.js";
import { renderSpec } from "../index.js";
import { AgentSdkChatModel } from "./agent-chat.js";
import { SdkChatModel, type ChatModel } from "./chat.js";
import { readCatalogs, readText, writeAtomic } from "./files.js";
import { startStudioServer, type StudioServer } from "./studio-server.js";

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

export function runCatalogList(
  opts: { vendor?: string; role?: string; kind?: string; json?: boolean; catalog: string[] },
  io: Io,
): number {
  const catalogs = readCatalogs(opts.catalog);
  if (catalogs.errors.length > 0) return report(io, catalogs.errors);
  const catalog = loadCatalog(catalogs.sources);
  if (!catalog.ok) return report(io, catalog.diagnostics);

  const filter: { vendor?: string; role?: string; kind?: string } = {};
  if (opts.vendor !== undefined) filter.vendor = opts.vendor;
  if (opts.role !== undefined) filter.role = opts.role;
  if (opts.kind !== undefined) filter.kind = opts.kind;
  const rows = catalog.value.list(filter).map((e) => ({ id: e.id, kind: e.kind, vendor: e.vendor, role: e.role, name: e.name }));

  if (opts.json) {
    io.out(`${JSON.stringify(rows, null, 2)}\n`);
    return 0;
  }
  if (rows.length === 0) {
    io.err("no catalog entries match\n");
    return 0;
  }
  const columns = ["id", "kind", "vendor", "role", "name"] as const;
  const widths = columns.map((c) => Math.max(c.length, ...rows.map((r) => r[c].length)));
  const line = (cells: string[]) => `${cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]!))).join("  ")}\n`;
  io.out(line(columns.map((c) => c.toUpperCase())));
  for (const r of rows) io.out(line(columns.map((c) => r[c])));
  return 0;
}

export interface StudioDeps {
  /** Opens a URL in the default browser. */
  openUrl?: (url: string, io: Io) => void;
  /** Resolves when the studio should stop (by default on SIGINT or SIGTERM). */
  stopSignal?: Promise<void>;
  /** Called once the server listens, with its URL. */
  onListening?: (url: string) => void;
  /** The model behind the chat; by default Claude, picked by ARCHSMITH_MODEL (see defaultChatModel). */
  chatModel?: ChatModel;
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

export async function runStudio(
  specFile: string,
  opts: { catalog: string[]; port: string | number; open: boolean },
  io: Io,
  deps: StudioDeps = {},
): Promise<number> {
  const port = Number(opts.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return report(io, [{ path: "", message: `invalid port "${opts.port}"; use a number from 0 to 65535` }]);
  }
  const errors: Diagnostic[] = [];
  for (const file of opts.catalog) {
    if (!existsSync(file)) errors.push({ path: "", source: file, message: "cannot read catalog file: file not found" });
  }
  const specDir = dirname(resolve(specFile));
  if (!existsSync(specDir) || !statSync(specDir).isDirectory()) {
    errors.push({ path: "", source: specFile, message: `the spec's directory ${specDir} does not exist` });
  }
  if (errors.length > 0) return report(io, errors);

  const chatModel = deps.chatModel ?? defaultChatModel(process.env);
  let server: StudioServer;
  try {
    server = await startStudioServer({
      specPath: specFile,
      catalogPaths: opts.catalog,
      port,
      assetsDir: STUDIO_ASSETS,
      chatModel,
    });
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    const message =
      err.code === "EADDRINUSE"
        ? `port ${port} is already in use; pick another with --port`
        : `cannot start the studio: ${err.message}`;
    return report(io, [{ path: "", message }]);
  }

  io.out(`archsmith studio for ${specFile}\n${server.url}\n`);
  if (chatModel instanceof AgentSdkChatModel) io.out("Chat: Claude subscription, through Claude Code\n");
  deps.onListening?.(server.url);
  if (opts.open) (deps.openUrl ?? openInBrowser)(server.url, io);
  await (deps.stopSignal ?? untilSignal());
  await server.close();
  return 0;
}

/**
 * With CLAUDE_CODE_OAUTH_TOKEN set, the chat runs through Claude Code on the
 * Claude subscription; otherwise it calls the Claude API with the SDK's credentials.
 */
export function defaultChatModel(env: NodeJS.ProcessEnv): ChatModel {
  const model = env.ARCHSMITH_MODEL || undefined;
  return env.CLAUDE_CODE_OAUTH_TOKEN ? new AgentSdkChatModel({ model, env }) : new SdkChatModel({ model });
}
