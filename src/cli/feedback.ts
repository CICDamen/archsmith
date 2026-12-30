import { createHash } from "node:crypto";
import { loadCatalog, type CatalogSource } from "../catalog/catalog.js";
import { renderSpec, VERSION } from "../index.js";
import { parseSpec, type DiagramSpec } from "../spec/spec.js";

/** What a rating keeps besides the spec text: the rendered document and the catalog ids used. */
export interface Snapshot {
  /** The `.drawio` document `archsmith render` gives for the spec, or undefined when the spec doesn't render. */
  drawio?: string;
  catalogIds: string[];
  /** Ids a rating may point at: node and group ids, and `from->to` for flows. */
  elements: string[];
  archsmithVersion: string;
}

export function flowElementId(flow: { from: string; to: string }): string {
  return `${flow.from}->${flow.to}`;
}

/** The ids and labels of a spec's nodes, groups and flows, for picking what a rating is about. */
export function specElements(spec: DiagramSpec): { id: string; kind: "node" | "group" | "flow"; label: string }[] {
  return [
    ...spec.nodes.map((n) => ({ id: n.id, kind: "node" as const, label: n.label ?? n.id })),
    ...spec.groups.map((g) => ({ id: g.id, kind: "group" as const, label: g.label ?? g.id })),
    ...spec.flows.map((f) => ({ id: flowElementId(f), kind: "flow" as const, label: f.label ?? flowElementId(f) })),
  ];
}

export async function snapshotOf(specText: string, catalogs: readonly CatalogSource[], sourceName: string): Promise<Snapshot> {
  const snapshot: Snapshot = { catalogIds: [], elements: [], archsmithVersion: VERSION };
  const catalog = loadCatalog(catalogs);
  if (!catalog.ok) return snapshot;
  const spec = parseSpec(specText, catalog.value, sourceName);
  if (!spec.ok) return snapshot;
  const ids = new Set<string>();
  for (const n of spec.value.nodes) ids.add(n.service);
  for (const g of spec.value.groups) if (g.service) ids.add(g.service);
  snapshot.catalogIds = [...ids].sort();
  snapshot.elements = specElements(spec.value).map((e) => e.id);
  const rendered = await renderSpec(specText, { catalogs, sourceName });
  if (rendered.ok) snapshot.drawio = rendered.value;
  return snapshot;
}

/** The key of a diagram rating: rating the same spec text again replaces it. */
export function diagramKey(specText: string): string {
  return `diagram:${createHash("sha256").update(specText).digest("hex")}`;
}
