import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parse } from "yaml";

export const DIAGRAM_SUFFIX = ".arch.yaml";
/** A diagram's file name: a plain name in the workspace, never a path or a dotfile. */
export const DIAGRAM_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.arch\.yaml$/;

export interface DiagramEntry {
  /** The file name, such as `checkout.arch.yaml`. */
  name: string;
  /** The spec's `title`, or null when it has none or doesn't parse. */
  title: string | null;
  /** When the file last changed, in milliseconds; 0 while it doesn't exist. */
  mtime: number;
}

export type CreateResult = { ok: true; entry: DiagramEntry } | { ok: false; error: "invalid" | "exists" | "unsupported" };

/** Turns a name such as "Checkout flow" into `checkout-flow.arch.yaml`, or undefined when no letter or digit is left. */
export function diagramFileName(name: string): string | undefined {
  const base = name
    .trim()
    .replace(/\.arch\.ya?ml$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base === "" ? undefined : `${base}${DIAGRAM_SUFFIX}`;
}

function titleOf(path: string): string | null {
  try {
    const doc: unknown = parse(readFileSync(path, "utf8"));
    const title = doc && typeof doc === "object" ? (doc as { title?: unknown }).title : undefined;
    return typeof title === "string" && title.trim() !== "" ? title.trim() : null;
  } catch {
    return null;
  }
}

function mtimeOf(path: string): number | undefined {
  try {
    const stat = statSync(path);
    return stat.isFile() ? stat.mtimeMs : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The diagrams a studio serves: one spec file (which need not exist yet), or the
 * `*.arch.yaml` files directly in a directory.
 */
export class Workspace {
  private constructor(
    readonly mode: "file" | "workspace",
    /** The directory holding the diagrams. */
    readonly dir: string,
    private readonly specPath?: string,
  ) {}

  static file(specPath: string): Workspace {
    const path = resolve(specPath);
    return new Workspace("file", resolve(path, ".."), path);
  }

  static directory(dir: string): Workspace {
    return new Workspace("workspace", resolve(dir));
  }

  /** Every diagram, most recently changed first. */
  list(): DiagramEntry[] {
    if (this.specPath) {
      const mtime = mtimeOf(this.specPath);
      return [{ name: basename(this.specPath), title: mtime === undefined ? null : titleOf(this.specPath), mtime: mtime ?? 0 }];
    }
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return [];
    }
    const entries: DiagramEntry[] = [];
    for (const name of names) {
      if (!DIAGRAM_NAME.test(name)) continue;
      const path = join(this.dir, name);
      const mtime = mtimeOf(path);
      if (mtime !== undefined) entries.push({ name, title: titleOf(path), mtime });
    }
    return entries.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name));
  }

  /** The path of a current diagram, or undefined for any other name. */
  pathOf(name: string): string | undefined {
    if (this.specPath) return name === basename(this.specPath) ? this.specPath : undefined;
    if (!DIAGRAM_NAME.test(name)) return undefined;
    const path = join(this.dir, name);
    return mtimeOf(path) === undefined ? undefined : path;
  }

  /** Creates a diagram from a name, holding `text`. */
  create(name: string, text: string): CreateResult {
    if (this.specPath) return { ok: false, error: "unsupported" };
    const file = diagramFileName(name);
    if (!file) return { ok: false, error: "invalid" };
    const path = join(this.dir, file);
    try {
      writeFileSync(path, text, { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return { ok: false, error: "exists" };
      throw e;
    }
    return { ok: true, entry: { name: file, title: titleOf(path), mtime: mtimeOf(path) ?? Date.now() } };
  }

  /** Deletes a diagram's file; returns false when there is no such diagram. Throws in single-file mode. */
  delete(name: string): boolean {
    if (this.specPath) throw new Error("a single-file studio can't delete its spec");
    const path = this.pathOf(name);
    if (!path) return false;
    rmSync(path);
    return true;
  }
}
