import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node } from "yaml";
import type { Diagnostic, Result } from "../diagnostics.js";

export type PathSegment = string | number;

/** A parsed YAML document that can map a path back to a line and column. */
export interface YamlSource {
  value: unknown;
  /** Location of the value at `path`; falls back to the nearest existing ancestor. */
  locate(path: readonly PathSegment[]): { line: number; column: number } | undefined;
  /** Builds a diagnostic at `path`. */
  diagnostic(path: readonly PathSegment[], message: string): Diagnostic;
}

export function formatPath(path: readonly PathSegment[]): string {
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") out += `[${seg}]`;
    else out += out.length === 0 ? seg : `.${seg}`;
  }
  return out;
}

export function parseYaml(text: string, source?: string): Result<YamlSource> {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter, prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length > 0) {
    const err = doc.errors[0]!;
    const pos = lineCounter.linePos(err.pos[0]);
    const message = err.message.split("\n")[0]!.replace(/ at line \d+, column \d+:?$/, "");
    return {
      ok: false,
      diagnostics: [
        { path: "", message: `invalid YAML: ${message}`, source, line: pos.line, column: pos.col },
      ],
    };
  }

  const posOf = (offset: number) => {
    const p = lineCounter.linePos(offset);
    return { line: p.line, column: p.col };
  };

  const locate = (path: readonly PathSegment[]) => {
    let node: unknown = doc.contents;
    let best: [number, number, number] | undefined = (node as Node | null)?.range ?? undefined;
    for (const seg of path) {
      if (isMap(node)) {
        const pair = node.items.find((p) => isScalar(p.key) && String(p.key.value) === String(seg));
        if (!pair) break;
        const keyRange = isScalar(pair.key) ? pair.key.range : undefined;
        const valueRange = (pair.value as Node | null)?.range;
        best = valueRange ?? keyRange ?? best;
        node = pair.value;
      } else if (isSeq(node) && typeof seg === "number") {
        const item = node.items[seg] as Node | undefined;
        if (!item) break;
        best = item.range ?? best;
        node = item;
      } else {
        break;
      }
    }
    return best ? posOf(best[0]) : undefined;
  };

  /** Unknown keys are reported at the key itself, which is where the user has to look. */
  const locateKey = (path: readonly PathSegment[]) => {
    if (path.length === 0) return undefined;
    const parentPath = path.slice(0, -1);
    const key = path[path.length - 1]!;
    let node: unknown = doc.contents;
    for (const seg of parentPath) {
      if (isMap(node)) node = node.items.find((p) => isScalar(p.key) && String(p.key.value) === String(seg))?.value;
      else if (isSeq(node) && typeof seg === "number") node = node.items[seg];
      else return undefined;
    }
    if (!isMap(node)) return undefined;
    const pair = node.items.find((p) => isScalar(p.key) && String(p.key.value) === String(key));
    const range = isScalar(pair?.key) ? pair.key.range : undefined;
    return range ? posOf(range[0]) : undefined;
  };

  const value = doc.toJS({ maxAliasCount: 100 }) as unknown;
  return {
    ok: true,
    value: {
      value,
      locate,
      diagnostic(path, message) {
        const pos = (message.startsWith("unknown field") ? locateKey(path) : undefined) ?? locate(path);
        return { path: formatPath(path), message, source, line: pos?.line, column: pos?.column };
      },
    },
  };
}
