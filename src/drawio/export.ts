import type { Box, LaidOutDiagram, LaidOutFlow, Point } from "../layout/layout.js";
import { element, pretty } from "./xml.js";

/** Cell id helpers: stable ids derived only from the spec. */
export const cellId = {
  group: (id: string) => `g:${id}`,
  node: (id: string) => `n:${id}`,
  flow: (f: { from: string; to: string; index: number }) => `f:${f.from}->${f.to}#${f.index}`,
  step: (f: { from: string; to: string; index: number }) => `${cellId.flow(f)}:step`,
};

const EDGE_STYLE =
  "edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=0;" +
  "endArrow=block;endFill=1;strokeColor=#545B64;fontSize=11;fontColor=#232F3E;labelBackgroundColor=#FFFFFF;";
const STEP_STYLE =
  "ellipse;html=0;aspect=fixed;fillColor=#232F3E;strokeColor=none;fontColor=#FFFFFF;fontStyle=1;fontSize=11;" +
  "align=center;verticalAlign=middle;spacing=0;";
/** Where a step marker sits along its flow: -1 is the source end, 0 the middle (where the label is). */
const STEP_POSITION = -0.6;
const STEP_SIZE = 20;

/** Labels are plain text, so what the spec says is exactly what draw.io shows. */
export function plainTextStyle(style: string): string {
  const s = style.length === 0 || style.endsWith(";") ? style : `${style};`;
  return /(^|;)html=1(;|$)/.test(s) ? s.replace(/(^|;)html=1(;|$)/, "$1html=0$2") : `${s}html=0;`;
}

/** Writes a laid-out diagram as an uncompressed, single-page draw.io document. */
export function exportDrawio(d: LaidOutDiagram): string {
  const groupAbs = new Map(d.groups.map((g) => [g.id, g.absolute]));
  const shapeAbs = new Map<string, Box>([...groupAbs, ...d.nodes.map((n) => [n.id, n.absolute] as const)]);
  const kind = new Map<string, "group" | "node">([
    ...d.groups.map((g) => [g.id, "group"] as const),
    ...d.nodes.map((n) => [n.id, "node"] as const),
  ]);
  const ref = (id: string) => (kind.get(id) === "group" ? cellId.group(id) : cellId.node(id));
  const parentRef = (group: string | undefined) => (group === undefined ? "1" : cellId.group(group));

  const cells: string[] = [element("mxCell", [["id", "0"]]), element("mxCell", [["id", "1"], ["parent", "0"]])];

  for (const g of d.groups) {
    cells.push(
      element(
        "mxCell",
        [["id", cellId.group(g.id)], ["value", g.label], ["style", plainTextStyle(g.style)], ["vertex", "1"], ["parent", parentRef(g.parent)]],
        [geometry(g.bounds)],
      ),
    );
  }

  for (const n of d.nodes) {
    cells.push(
      element(
        "mxCell",
        [["id", cellId.node(n.id)], ["value", n.label], ["style", plainTextStyle(n.style)], ["vertex", "1"], ["parent", parentRef(n.group)]],
        [geometry(n.bounds)],
      ),
    );
  }

  for (const f of d.flows) {
    const origin = f.parent === undefined ? { x: 0, y: 0 } : groupAbs.get(f.parent)!;
    const style = EDGE_STYLE + terminalStyle(f, shapeAbs);
    const bends = f.route.slice(1, -1).map((p) => ({ x: p.x - origin.x, y: p.y - origin.y }));
    const geo = element(
      "mxGeometry",
      [["relative", "1"], ["as", "geometry"]],
      bends.length > 0
        ? [element("Array", [["as", "points"]], bends.map((p) => element("mxPoint", [["x", p.x], ["y", p.y]])))]
        : [],
    );
    cells.push(
      element(
        "mxCell",
        [
          ["id", cellId.flow(f)],
          ["value", f.label ?? ""],
          ["style", style],
          ["edge", "1"],
          ["parent", parentRef(f.parent)],
          ["source", ref(f.from)],
          ["target", ref(f.to)],
        ],
        [geo],
      ),
    );
    if (f.step !== undefined) {
      const size = f.step >= 10 ? STEP_SIZE + 4 : STEP_SIZE;
      cells.push(
        element(
          "mxCell",
          [["id", cellId.step(f)], ["value", String(f.step)], ["style", STEP_STYLE], ["vertex", "1"], ["connectable", "0"], ["parent", cellId.flow(f)]],
          [
            element(
              "mxGeometry",
              [["x", STEP_POSITION], ["width", size], ["height", size], ["relative", "1"], ["as", "geometry"]],
              [element("mxPoint", [["x", -size / 2], ["y", -size / 2], ["as", "offset"]])],
            ),
          ],
        ),
      );
    }
  }

  const model = element(
    "mxGraphModel",
    [
      ["dx", Math.ceil(d.width)],
      ["dy", Math.ceil(d.height)],
      ["grid", "1"],
      ["gridSize", "10"],
      ["guides", "1"],
      ["tooltips", "1"],
      ["connect", "1"],
      ["arrows", "1"],
      ["fold", "1"],
      ["page", "0"],
      ["pageScale", "1"],
      ["pageWidth", Math.max(850, Math.ceil(d.width))],
      ["pageHeight", Math.max(1100, Math.ceil(d.height))],
      ["math", "0"],
      ["shadow", "0"],
    ],
    [element("root", [], cells)],
  );
  const doc = element("mxfile", [["host", "archsmith"]], [element("diagram", [["id", "archsmith-page-1"], ["name", d.title ?? "Page-1"]], [model])]);
  return pretty(doc);
}

function geometry(b: Box): string {
  return element("mxGeometry", [["x", b.x], ["y", b.y], ["width", b.width], ["height", b.height], ["as", "geometry"]]);
}

/** Pins the flow's ends where the layout put them, so draw.io draws the computed route. */
function terminalStyle(f: LaidOutFlow, shapes: Map<string, Box>): string {
  if (f.route.length < 2) return "";
  const end = (p: Point, box: Box | undefined, prefix: "exit" | "entry") => {
    if (!box || box.width === 0 || box.height === 0) return "";
    const fx = clamp((p.x - box.x) / box.width);
    const fy = clamp((p.y - box.y) / box.height);
    return `${prefix}X=${fx};${prefix}Y=${fy};${prefix}Dx=0;${prefix}Dy=0;${prefix}Perimeter=0;`;
  };
  return end(f.route[0]!, shapes.get(f.from), "exit") + end(f.route[f.route.length - 1]!, shapes.get(f.to), "entry");
}

function clamp(v: number): number {
  return Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;
}
