import { describe, expect, test } from "vitest";
import { buildElkGraph, GROUP_LABEL_HEIGHT, layoutDiagram, type LaidOutDiagram } from "../src/layout/index.js";
import { center, diagramOf, inside, laidOut, overlaps } from "./helpers.js";

const NESTED = `
direction: left-to-right
groups:
  region: { service: aws-region }
  vpc: { service: aws-vpc, parent: region }
  subnet-a: { service: aws-subnet, parent: vpc, label: Subnet A }
  storage: { label: Storage }
nodes:
  user: { service: user, label: Shopper }
  api: { service: aws-api-gateway }
  fn: { service: aws-lambda, group: subnet-a }
  db: { service: aws-rds, group: subnet-a }
  docs: { service: aws-s3, group: storage, label: Product docs }
flows:
  - { from: user, to: api, step: 1 }
  - { from: api, to: fn, step: 2, label: invoke }
  - { from: fn, to: db, label: query }
  - { from: fn, to: docs, label: read }
`;

const MANY = `
groups:
  big: { label: Many things }
nodes:
${Array.from({ length: 10 }, (_, i) => `  n${i}: { service: ${["aws-s3", "azure-openai", "generic-service", "gcp-cloud-run", "user"][i % 5]}, group: big, label: "Node number ${i}" }`).join("\n")}
flows:
  - { from: n0, to: n1 }
  - { from: n0, to: n2 }
  - { from: n2, to: n3 }
  - { from: n5, to: n6, label: something long here }
`;

function checkGeometry(d: LaidOutDiagram) {
  const groups = new Map(d.groups.map((g) => [g.id, g]));
  // Members inside their group, below the label area.
  for (const n of d.nodes) {
    if (n.group === undefined) continue;
    const g = groups.get(n.group)!.absolute;
    const content = { ...g, y: g.y + GROUP_LABEL_HEIGHT, height: g.height - GROUP_LABEL_HEIGHT };
    expect(inside(n.absolute, content), `${n.id} inside ${n.group}`).toBe(true);
    expect(inside(n.labelBox, g), `${n.id} label inside ${n.group}`).toBe(true);
  }
  for (const g of d.groups) {
    if (g.parent === undefined) continue;
    const p = groups.get(g.parent)!.absolute;
    const content = { ...p, y: p.y + GROUP_LABEL_HEIGHT, height: p.height - GROUP_LABEL_HEIGHT };
    expect(inside(g.absolute, content), `${g.id} inside ${g.parent}`).toBe(true);
  }
  // No overlapping nodes or labels.
  for (const a of d.nodes) {
    for (const b of d.nodes) {
      if (a === b) continue;
      expect(overlaps(a.absolute, b.absolute), `${a.id} overlaps ${b.id}`).toBe(false);
      expect(overlaps(a.labelBox, b.absolute), `${a.id} label overlaps ${b.id}`).toBe(false);
    }
    // A node outside a group doesn't overlap it.
    for (const g of d.groups) {
      const contained = a.group === g.id || (a.group !== undefined && ancestors(d, a.group).includes(g.id));
      if (!contained) expect(overlaps(a.absolute, g.absolute), `${a.id} overlaps group ${g.id}`).toBe(false);
    }
  }
  // Sibling groups don't overlap.
  for (const a of d.groups) {
    for (const b of d.groups) {
      if (a !== b && a.parent === b.parent) expect(overlaps(a.absolute, b.absolute), `${a.id} overlaps ${b.id}`).toBe(false);
    }
  }
  // Orthogonal routes.
  for (const f of d.flows) {
    expect(f.route.length, `${f.from}->${f.to} routed`).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < f.route.length; i++) {
      const p = f.route[i - 1]!;
      const q = f.route[i]!;
      expect(p.x === q.x || p.y === q.y, `${f.from}->${f.to} segment ${i} orthogonal`).toBe(true);
    }
  }
}

function ancestors(d: LaidOutDiagram, group: string): string[] {
  const parent = new Map(d.groups.map((g) => [g.id, g.parent]));
  const out: string[] = [];
  for (let cur = parent.get(group); cur !== undefined; cur = parent.get(cur)) out.push(cur);
  return out;
}

describe("ELK graph", () => {
  test("nested groups become nested ELK nodes with label padding; flows live in the common container", () => {
    const { root } = buildElkGraph(diagramOf(NESTED));
    expect(root.layoutOptions).toMatchObject({
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
    });
    expect(root.children!.map((c) => c.id)).toEqual(["region", "storage", "user", "api"]);
    const region = root.children![0]!;
    const vpc = region.children![0]!;
    const subnet = vpc.children![0]!;
    expect(vpc.id).toBe("vpc");
    expect(subnet.children!.map((c) => c.id)).toEqual(["fn", "db"]);
    expect(subnet.layoutOptions!["elk.padding"]).toMatch(/top=(\d+)/);
    expect(Number(subnet.layoutOptions!["elk.padding"]!.match(/top=(\d+)/)![1])).toBeGreaterThan(GROUP_LABEL_HEIGHT);
    // fn -> db is inside the subnet; the rest cross groups and live at the root.
    expect(subnet.edges!.map((e) => e.id)).toEqual(["fn->db#0"]);
    expect(root.edges!.map((e) => e.id)).toEqual(["user->api#0", "api->fn#0", "fn->docs#0"]);
    // Icons carry their label below as an ELK label.
    expect(root.children![2]!.labels![0]!.text).toBe("Shopper");
  });

  test("direction maps to ELK", () => {
    const { root } = buildElkGraph(diagramOf("direction: bottom-to-top\nnodes:\n  a: { service: aws-s3 }\n"));
    expect(root.layoutOptions!["elk.direction"]).toBe("UP");
  });
});

describe("layout geometry", () => {
  test("nested boundaries, containment, no overlaps, orthogonal routes", async () => {
    checkGeometry(await laidOut(NESTED));
  });

  test("many nodes in one group", async () => {
    const d = await laidOut(MANY);
    expect(d.nodes).toHaveLength(10);
    checkGeometry(d);
  });

  test("bounds are relative to the parent group", async () => {
    const d = await laidOut(NESTED);
    const vpc = d.groups.find((g) => g.id === "vpc")!;
    const region = d.groups.find((g) => g.id === "region")!;
    expect(vpc.bounds.x).toBe(vpc.absolute.x - region.absolute.x);
    expect(vpc.bounds.y).toBe(vpc.absolute.y - region.absolute.y);
    const user = d.nodes.find((n) => n.id === "user")!;
    expect(user.bounds).toEqual(user.absolute);
  });

  test("flows record their innermost common group", async () => {
    const d = await laidOut(NESTED);
    expect(d.flows.map((f) => f.parent)).toEqual([undefined, undefined, "subnet-a", undefined]);
  });

  test("boxes grow to fit their label", async () => {
    const d = await laidOut('nodes:\n  s: { service: generic-service, label: "A rather long service name" }\n');
    expect(d.nodes[0]!.width).toBeGreaterThan(120);
  });

  test("flows to and from groups", async () => {
    const d = await laidOut(
      "groups:\n  g: { label: G }\n  h: { label: H }\nnodes:\n  a: { service: aws-s3 }\n  b: { service: aws-s3, group: g }\n  c: { service: aws-s3, group: h }\nflows:\n  - { from: a, to: g }\n  - { from: g, to: h }\n  - { from: b, to: c }\n",
    );
    checkGeometry(d);
  });
});

describe("direction", () => {
  const chain = (dir: string) =>
    `direction: ${dir}\nnodes:\n  a: { service: aws-s3 }\n  b: { service: aws-lambda }\n  c: { service: aws-rds }\nflows:\n  - { from: a, to: b }\n  - { from: b, to: c }\n`;
  const pos = async (dir: string) => {
    const d = await laidOut(chain(dir));
    return Object.fromEntries(d.nodes.map((n) => [n.id, center(n.absolute)]));
  };

  test("left-to-right", async () => {
    const p = await pos("left-to-right");
    expect(p.a!.x).toBeLessThan(p.b!.x);
    expect(p.b!.x).toBeLessThan(p.c!.x);
  });

  test("right-to-left", async () => {
    const p = await pos("right-to-left");
    expect(p.a!.x).toBeGreaterThan(p.b!.x);
    expect(p.b!.x).toBeGreaterThan(p.c!.x);
  });

  test("top-to-bottom", async () => {
    const p = await pos("top-to-bottom");
    expect(p.a!.y).toBeLessThan(p.b!.y);
    expect(p.b!.y).toBeLessThan(p.c!.y);
  });

  test("bottom-to-top", async () => {
    const p = await pos("bottom-to-top");
    expect(p.a!.y).toBeGreaterThan(p.b!.y);
    expect(p.b!.y).toBeGreaterThan(p.c!.y);
  });

  test("top-to-bottom geometry holds", async () => {
    checkGeometry(await laidOut(NESTED.replace("left-to-right", "top-to-bottom")));
  });
});

describe("determinism", () => {
  test("same diagram, same layout", async () => {
    const a = await layoutDiagram(diagramOf(NESTED));
    const b = await layoutDiagram(diagramOf(NESTED));
    expect(b).toEqual(a);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
});
