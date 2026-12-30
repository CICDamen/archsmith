import type { DiagramSpec } from "./spec.js";

/** A node, group or flow of a spec that a rating can point at. */
export interface SpecElement {
  /** Node and group ids as written; `from->to` for flows. */
  id: string;
  kind: "node" | "group" | "flow";
  label: string;
}

export function flowElementId(flow: { from: string; to: string }): string {
  return `${flow.from}->${flow.to}`;
}

/** The ids and labels of a spec's nodes, groups and flows, for picking what a rating is about. */
export function specElements(spec: DiagramSpec): SpecElement[] {
  return [
    ...spec.nodes.map((n) => ({ id: n.id, kind: "node" as const, label: n.label ?? n.id })),
    ...spec.groups.map((g) => ({ id: g.id, kind: "group" as const, label: g.label ?? g.id })),
    ...spec.flows.map((f) => ({ id: flowElementId(f), kind: "flow" as const, label: f.label ?? flowElementId(f) })),
  ];
}
