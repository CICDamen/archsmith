import { builtinCatalog } from "../src/catalog/index.js";
import { layoutDiagram, type Box, type LaidOutDiagram } from "../src/layout/index.js";
import { resolveDiagram, type Diagram } from "../src/model/index.js";
import { parseSpec } from "../src/spec/index.js";

export function diagramOf(text: string): Diagram {
  const catalog = builtinCatalog();
  const res = parseSpec(text, catalog);
  if (!res.ok) throw new Error(JSON.stringify(res.diagnostics, null, 2));
  return resolveDiagram(res.value, catalog);
}

export async function laidOut(text: string): Promise<LaidOutDiagram> {
  return layoutDiagram(diagramOf(text));
}

export function inside(inner: Box, outer: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

export const center = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
