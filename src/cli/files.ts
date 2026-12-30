import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { CatalogSource } from "../catalog/catalog.js";
import type { IconReader } from "../catalog/icons.js";
import { parse as parseYaml } from "yaml";
import type { Diagnostic } from "../diagnostics.js";

export function readText(path: string, what: string): { text: string } | { error: Diagnostic } {
  try {
    return { text: readFileSync(path, "utf8") };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    const reason = code === "ENOENT" ? "file not found" : code === "EISDIR" ? "is a directory" : (e as Error).message;
    return { error: { path: "", source: path, message: `cannot read ${what}: ${reason}` } };
  }
}

export function readCatalogs(files: readonly string[]): { sources: CatalogSource[]; errors: Diagnostic[] } {
  const sources: CatalogSource[] = [];
  const errors: Diagnostic[] = [];
  for (const file of files) {
    const res = readText(file, "catalog file");
    if ("error" in res) errors.push(res.error);
    else sources.push({ text: res.text, name: file, readIcon: iconReaderFor(file) });
  }
  return { sources, errors };
}

/** Reads icon files named in a catalog file, relative to that file's folder. */
export function iconReaderFor(catalogFile: string): IconReader {
  const dir = dirname(resolve(catalogFile));
  return (path) => {
    try {
      return { data: new Uint8Array(readFileSync(resolve(dir, path))) };
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      return { error: code === "ENOENT" ? "file not found" : code === "EISDIR" ? "is a directory" : (e as Error).message };
    }
  };
}

/** Writes via a temporary file and a rename, so a failure never leaves a partial or clobbered file. */
export function writeAtomic(path: string, content: string): void {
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

/**
 * The icon files a catalog file names, as base64 by the path written in the
 * entry, for a page that renders without file access. Files that can't be
 * read are left out, so rendering reports them.
 */
export function catalogIcons(catalogFile: string, text: string): Record<string, string> {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch {
    return {};
  }
  const entries = (doc as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return {};
  const read = iconReaderFor(catalogFile);
  const icons: Record<string, string> = {};
  for (const e of entries) {
    const icon = (e as { icon?: unknown } | null)?.icon;
    if (typeof icon !== "string" || /^[a-z][a-z0-9+.-]*:/i.test(icon) || icon in icons) continue;
    const res = read(icon);
    if ("data" in res) icons[icon] = Buffer.from(res.data).toString("base64");
  }
  return icons;
}
