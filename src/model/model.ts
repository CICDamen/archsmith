import { DEFAULT_GROUP_SERVICE, type Catalog, type CatalogEntry } from "../catalog/catalog.js";
import type { DiagramSpec, Direction } from "../spec/spec.js";

/**
 * The format-neutral diagram: what is drawn, with catalog appearance resolved,
 * but no positions. Later changes plug in here: the draw.io importer produces
 * a Diagram, and conventions transform one.
 */
export interface Diagram {
  title?: string;
  direction: Direction;
  /** Groups in depth-first order of the group tree, siblings in spec order. */
  groups: DiagramGroup[];
  nodes: DiagramNode[];
  flows: DiagramFlow[];
}

interface Appearance {
  /** Catalog entry id the appearance comes from. */
  service: string;
  vendor: string;
  role: string;
  /** draw.io style string from the catalog. */
  style: string;
}

export interface DiagramGroup extends Appearance {
  id: string;
  label: string;
  /** Id of the parent group, if any. */
  parent?: string;
}

export interface DiagramNode extends Appearance {
  id: string;
  label: string;
  /** Id of the group the node sits in, if any. */
  group?: string;
  width: number;
  height: number;
}

export interface DiagramFlow {
  from: string;
  to: string;
  label?: string;
  step?: number;
  /** Position among flows with the same `from` and `to`, counting from 0. */
  index: number;
}

/** Resolves a validated spec against the catalog it was validated with. */
export function resolveDiagram(spec: DiagramSpec, catalog: Catalog): Diagram {
  const entry = (id: string): CatalogEntry => {
    const e = catalog.get(id);
    if (!e) throw new Error(`catalog has no entry "${id}"; was the spec validated with this catalog?`);
    return e;
  };
  const appearance = (e: CatalogEntry): Appearance => ({ service: e.id, vendor: e.vendor, role: e.role, style: e.style });

  const groupsById = new Map(
    spec.groups.map((g) => {
      const e = entry(g.service ?? DEFAULT_GROUP_SERVICE);
      const label = g.label ?? (g.service !== undefined ? e.name : g.id);
      const group: DiagramGroup = { id: g.id, label, ...appearance(e) };
      if (g.parent !== undefined) group.parent = g.parent;
      return [g.id, group] as const;
    }),
  );

  // Depth-first order, so a parent always comes before its children.
  const children = new Map<string | undefined, DiagramGroup[]>();
  for (const g of spec.groups) {
    const list = children.get(g.parent) ?? [];
    list.push(groupsById.get(g.id)!);
    children.set(g.parent, list);
  }
  const groups: DiagramGroup[] = [];
  const visit = (parent: string | undefined) => {
    for (const g of children.get(parent) ?? []) {
      groups.push(g);
      visit(g.id);
    }
  };
  visit(undefined);

  const nodes = spec.nodes.map((n): DiagramNode => {
    const e = entry(n.service);
    const node: DiagramNode = { id: n.id, label: n.label ?? e.name, ...appearance(e), width: e.width, height: e.height };
    if (n.group !== undefined) node.group = n.group;
    return node;
  });

  const seen = new Map<string, number>();
  const flows = spec.flows.map((f): DiagramFlow => {
    const key = `${f.from}\u0000${f.to}`;
    const index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    const flow: DiagramFlow = { from: f.from, to: f.to, index };
    if (f.label !== undefined) flow.label = f.label;
    if (f.step !== undefined) flow.step = f.step;
    return flow;
  });

  const diagram: Diagram = { direction: spec.direction, groups, nodes, flows };
  if (spec.title !== undefined) diagram.title = spec.title;
  return diagram;
}

/** Ids of the groups containing `id` (a node or group), innermost first. */
export function ancestorGroups(diagram: Diagram, id: string): string[] {
  const groupParent = new Map(diagram.groups.map((g) => [g.id, g.parent]));
  const nodeGroup = new Map(diagram.nodes.map((n) => [n.id, n.group]));
  const out: string[] = [];
  let cur = nodeGroup.has(id) ? nodeGroup.get(id) : groupParent.get(id);
  while (cur !== undefined) {
    out.push(cur);
    cur = groupParent.get(cur);
  }
  return out;
}
