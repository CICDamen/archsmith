import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { loadCatalog, type CatalogSource } from "../catalog/catalog.js";
import { formatDiagnostic, type Diagnostic } from "../diagnostics.js";
import { renderSpec } from "../index.js";

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

/** `checkout.arch.yaml` -> `checkout.drawio`, next to the spec. */
export function defaultOutputPath(specFile: string): string {
  const name = basename(specFile).replace(/\.(ya?ml)$/i, "").replace(/\.arch$/i, "");
  return join(dirname(specFile), `${name}.drawio`);
}

function readText(path: string, what: string): { text: string } | { error: Diagnostic } {
  try {
    return { text: readFileSync(path, "utf8") };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    const reason = code === "ENOENT" ? "file not found" : code === "EISDIR" ? "is a directory" : (e as Error).message;
    return { error: { path: "", source: path, message: `cannot read ${what}: ${reason}` } };
  }
}

function readCatalogs(files: readonly string[]): { sources: CatalogSource[]; errors: Diagnostic[] } {
  const sources: CatalogSource[] = [];
  const errors: Diagnostic[] = [];
  for (const file of files) {
    const res = readText(file, "catalog file");
    if ("error" in res) errors.push(res.error);
    else sources.push({ text: res.text, name: file });
  }
  return { sources, errors };
}

function report(io: Io, diagnostics: readonly Diagnostic[]): number {
  for (const d of diagnostics) io.err(`${formatDiagnostic(d)}\n`);
  return 1;
}

/** Writes via a temporary file and a rename, so a failure never leaves a partial or clobbered file. */
function writeAtomic(path: string, content: string): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${basename(path)}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, content);
    renameSync(tmp, path);
  } catch (e) {
    if (existsSync(tmp)) rmSync(tmp);
    throw e;
  }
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
