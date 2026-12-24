import elkBundled from "elkjs/lib/elk.bundled.js";
import type { ELK, ElkExtendedEdge, ElkNode, LayoutOptions } from "elkjs/lib/elk-api.js";
import type { Diagram, DiagramFlow, DiagramGroup, DiagramNode } from "../model/model.js";
import type { Direction } from "../spec/spec.js";
import { textHeight, textWidth } from "./text.js";

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LaidOutGroup extends DiagramGroup {
  /** Position relative to the parent group (or the page), and size. */
  bounds: Box;
  /** Position on the page. */
  absolute: Box;
}

export interface LaidOutNode extends DiagramNode {
  /** The shape itself, relative to its group (or the page). `width`/`height` may grow to fit a label. */
  bounds: Box;
  absolute: Box;
  /** Where the label is drawn, on the page; inside `absolute` unless the label sits below the shape. */
  labelBox: Box;
}

export interface LaidOutFlow extends DiagramFlow {
  /** Group the flow belongs to: the innermost group containing both ends. Undefined for the page. */
  parent?: string;
  /** Route on the page: start point, bend points, end point. */
  route: Point[];
}

export interface LaidOutDiagram {
  title?: string;
  direction: Direction;
  width: number;
  height: number;
  groups: LaidOutGroup[];
  nodes: LaidOutNode[];
  flows: LaidOutFlow[];
}

// elk.bundled.js is CommonJS: depending on the loader, the constructor is the
// default import itself or its `default` property.
type ElkConstructor = new () => ELK;
const ElkCtor: ElkConstructor =
  (elkBundled as unknown as { default?: ElkConstructor }).default ?? (elkBundled as unknown as ElkConstructor);

/** Space at the top of a group for its label (and vendor icon). */
export const GROUP_LABEL_HEIGHT = 36;
const GROUP_PADDING = { top: GROUP_LABEL_HEIGHT + 12, left: 24, bottom: 24, right: 24 };
/** Room to the left of a group label for the vendor group icon some styles draw. */
const GROUP_LABEL_INSET = 34;
const PAGE_MARGIN = 40;
const LABEL_GAP = 4;
const BOX_LABEL_PADDING = 16;

const ELK_DIRECTION: Record<Direction, string> = {
  "left-to-right": "RIGHT",
  "right-to-left": "LEFT",
  "top-to-bottom": "DOWN",
  "bottom-to-top": "UP",
};

function containerOptions(direction: Direction): LayoutOptions {
  return {
    "elk.direction": ELK_DIRECTION[direction],
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.spacing.nodeNode": "40",
    "elk.layered.spacing.nodeNodeBetweenLayers": "64",
    "elk.spacing.edgeNode": "24",
    "elk.spacing.edgeEdge": "14",
    "elk.layered.spacing.edgeNodeBetweenLayers": "24",
    "elk.layered.spacing.edgeEdgeBetweenLayers": "14",
    "elk.spacing.componentComponent": "60",
    "elk.spacing.labelNode": String(LABEL_GAP),
    "elk.edgeLabels.placement": "CENTER",
    "elk.nodeLabels.placement": "OUTSIDE V_BOTTOM H_CENTER",
    "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
  };
}

/** draw.io puts the label below the shape for icon styles. */
export function labelBelow(style: string): boolean {
  return /(^|;)verticalLabelPosition=bottom(;|$)/.test(style) || /^image;/.test(style) || /(^|;)shape=image(;|$)/.test(style);
}

interface NodeSize {
  width: number;
  height: number;
  below: boolean;
  labelW: number;
  labelH: number;
}

/** The ELK input graph for a diagram, plus what is needed to read the result back. */
export interface ElkBuild {
  root: ElkNode;
  nodeSizes: Map<string, NodeSize>;
  flowIds: string[];
  /** Innermost group containing both ends of a flow; undefined for the page. */
  flowContainer: (from: string, to: string) => string | undefined;
}

/** Builds the compound ELK graph: groups become nested ELK nodes, flows live in their innermost common group. */
export function buildElkGraph(diagram: Diagram): ElkBuild {
  const opts = containerOptions(diagram.direction);

  // Containers and membership.
  const groupParent = new Map(diagram.groups.map((g) => [g.id, g.parent]));
  const nodeGroup = new Map(diagram.nodes.map((n) => [n.id, n.group]));
  const groupIds = new Set(diagram.groups.map((g) => g.id));

  /** Groups containing an element, outermost last; a group endpoint counts as containing itself. */
  const containers = (id: string, includeSelf: boolean): string[] => {
    const out: string[] = [];
    let cur = groupIds.has(id) ? (includeSelf ? id : groupParent.get(id)) : nodeGroup.get(id);
    while (cur !== undefined) {
      out.push(cur);
      cur = groupParent.get(cur);
    }
    return out;
  };
  const commonContainer = (a: string, b: string, includeSelf: boolean): string | undefined => {
    const ca = containers(a, includeSelf);
    const cb = new Set(containers(b, includeSelf));
    return ca.find((g) => cb.has(g));
  };

  // ELK nodes.
  const elkNodes = new Map<string, ElkNode>();
  for (const g of diagram.groups) {
    const labelW = textWidth(g.label, true) + GROUP_LABEL_INSET + 16;
    elkNodes.set(g.id, {
      id: g.id,
      children: [],
      edges: [],
      layoutOptions: {
        ...opts,
        "elk.padding": `[top=${GROUP_PADDING.top},left=${GROUP_PADDING.left},bottom=${GROUP_PADDING.bottom},right=${GROUP_PADDING.right}]`,
        "elk.nodeSize.constraints": "MINIMUM_SIZE",
        "elk.nodeSize.minimum": `(${Math.max(160, labelW)}, ${GROUP_PADDING.top + 48})`,
      },
    });
  }

  const nodeSizes = new Map<string, NodeSize>();
  for (const n of diagram.nodes) {
    const below = labelBelow(n.style);
    const labelW = textWidth(n.label);
    const labelH = textHeight(n.label);
    // Shapes with the label inside grow to fit it.
    const width = below ? n.width : Math.max(n.width, labelW + BOX_LABEL_PADDING);
    const height = below ? n.height : Math.max(n.height, labelH + BOX_LABEL_PADDING);
    nodeSizes.set(n.id, { width, height, below, labelW, labelH });
    const node: ElkNode = { id: n.id, width, height };
    if (below) node.labels = [{ id: `${n.id}:label`, text: n.label, width: labelW, height: labelH }];
    elkNodes.set(n.id, node);
  }

  const root: ElkNode = {
    id: "__root__",
    layoutOptions: {
      ...opts,
      "elk.algorithm": "layered",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      // Keep spec order where the layout allows it (only supported at the top level).
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.json.shapeCoords": "ROOT",
      "elk.json.edgeCoords": "ROOT",
      "elk.padding": `[top=${PAGE_MARGIN},left=${PAGE_MARGIN},bottom=${PAGE_MARGIN},right=${PAGE_MARGIN}]`,
    },
    children: [],
    edges: [],
  };
  const containerNode = (id: string | undefined): ElkNode => (id === undefined ? root : elkNodes.get(id)!);

  // Children in spec order: groups (parents before children), then nodes.
  for (const g of diagram.groups) containerNode(g.parent).children!.push(elkNodes.get(g.id)!);
  for (const n of diagram.nodes) containerNode(n.group).children!.push(elkNodes.get(n.id)!);

  // Edges live in the innermost container holding both ends.
  const flowIds = diagram.flows.map((f) => `${f.from}->${f.to}#${f.index}`);
  diagram.flows.forEach((f, i) => {
    const edge: ElkExtendedEdge = { id: flowIds[i]!, sources: [f.from], targets: [f.to] };
    if (f.label !== undefined) {
      edge.labels = [{ id: `${flowIds[i]}:label`, text: f.label, width: textWidth(f.label) + 8, height: textHeight(f.label) }];
    }
    containerNode(commonContainer(f.from, f.to, true)).edges!.push(edge);
  });

  return { root, nodeSizes, flowIds, flowContainer: (a, b) => commonContainer(a, b, true) };
}

/**
 * Lays out a diagram: places nodes and nested groups without overlaps,
 * following the diagram's direction, and routes flows orthogonally. The same
 * diagram always gets the same layout.
 */
export async function layoutDiagram(diagram: Diagram): Promise<LaidOutDiagram> {
  const { root, nodeSizes, flowIds, flowContainer } = buildElkGraph(diagram);
  const elk = new ElkCtor();
  const result = await elk.layout(root);

  // Collect absolute positions (shapeCoords/edgeCoords ROOT).
  const abs = new Map<string, Box>();
  const elkEdges = new Map<string, ElkExtendedEdge>();
  const walk = (n: ElkNode) => {
    for (const c of n.children ?? []) {
      abs.set(c.id, { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 });
      walk(c);
    }
    for (const e of n.edges ?? []) elkEdges.set(e.id, e);
  };
  walk(result);

  const relativeTo = (box: Box, parent: string | undefined): Box => {
    if (parent === undefined) return { ...box };
    const p = abs.get(parent)!;
    return { x: box.x - p.x, y: box.y - p.y, width: box.width, height: box.height };
  };

  const groups: LaidOutGroup[] = diagram.groups.map((g) => {
    const a = round(abs.get(g.id)!);
    return { ...g, absolute: a, bounds: round(relativeTo(a, g.parent)) };
  });

  const nodes: LaidOutNode[] = diagram.nodes.map((n) => {
    const size = nodeSizes.get(n.id)!;
    const a = round(abs.get(n.id)!);
    const labelBox = size.below
      ? round({ x: a.x + (a.width - size.labelW) / 2, y: a.y + a.height + LABEL_GAP, width: size.labelW, height: size.labelH })
      : { ...a };
    return { ...n, width: size.width, height: size.height, absolute: a, bounds: round(relativeTo(a, n.group)), labelBox };
  });

  const flows: LaidOutFlow[] = diagram.flows.map((f, i) => {
    const e = elkEdges.get(flowIds[i]!);
    const section = e?.sections?.[0];
    const route: Point[] = section
      ? [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((p) => ({ x: r(p.x), y: r(p.y) }))
      : [];
    const out: LaidOutFlow = { ...f, route: dedupe(route) };
    const parent = flowContainer(f.from, f.to);
    if (parent !== undefined) out.parent = parent;
    return out;
  });

  const laidOut: LaidOutDiagram = {
    direction: diagram.direction,
    width: r(result.width ?? 0),
    height: r(result.height ?? 0),
    groups,
    nodes,
    flows,
  };
  if (diagram.title !== undefined) laidOut.title = diagram.title;
  return laidOut;
}

/** Rounds to 0.5 px: stable output, and no float noise in the drawing. */
function r(v: number): number {
  return Math.round(v * 2) / 2;
}

function round(b: Box): Box {
  return { x: r(b.x), y: r(b.y), width: r(b.width), height: r(b.height) };
}

function dedupe(points: Point[]): Point[] {
  return points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
}
