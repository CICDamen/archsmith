/** A tiny XML writer: fixed attribute order (as given), full escaping, no whitespace surprises. */

export type Attrs = ReadonlyArray<readonly [string, string | number | undefined]>;

export function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\r\n|\r|\n/g, "&#10;")
    .replace(/\t/g, "&#9;");
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`cannot write non-finite number ${n}`);
  const v = Object.is(n, -0) ? 0 : n;
  return String(Math.round(v * 10000) / 10000);
}

function attrs(list: Attrs): string {
  return list
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => ` ${k}="${typeof v === "number" ? formatNumber(v) : escapeAttr(v!)}"`)
    .join("");
}

/** An element; with no children it is self-closing. Children are already-written XML strings. */
export function element(name: string, attributes: Attrs = [], children: readonly string[] = []): string {
  if (children.length === 0) return `<${name}${attrs(attributes)}/>`;
  return `<${name}${attrs(attributes)}>${children.join("")}</${name}>`;
}

/** Puts one element per line, indented. Only for documents built with `element` (no text nodes). */
export function pretty(xml: string): string {
  const tokens = xml.match(/<[^>]+>/g) ?? [];
  let depth = 0;
  const lines: string[] = [];
  for (const t of tokens) {
    if (t.startsWith("</")) {
      depth--;
      lines.push("  ".repeat(depth) + t);
    } else if (t.endsWith("/>")) {
      lines.push("  ".repeat(depth) + t);
    } else {
      lines.push("  ".repeat(depth) + t);
      depth++;
    }
  }
  return lines.join("\n") + "\n";
}
