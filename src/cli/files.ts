import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { CatalogSource } from "../catalog/catalog.js";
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
    else sources.push({ text: res.text, name: file });
  }
  return { sources, errors };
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
