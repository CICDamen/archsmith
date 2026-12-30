import { describe, expect, test } from "vitest";
import { builtinCatalog } from "../src/catalog/index.js";
import { parseSpec, type DiagramSpec } from "../src/spec/index.js";
import type { Diagnostic } from "../src/diagnostics.js";

const catalog = builtinCatalog();

function valid(text: string): DiagramSpec {
  const res = parseSpec(text, catalog, "spec.yaml");
  if (!res.ok) throw new Error(JSON.stringify(res.diagnostics, null, 2));
  return res.value;
}

function errors(text: string): Diagnostic[] {
  const res = parseSpec(text, catalog, "spec.yaml");
  if (res.ok) throw new Error("expected validation to fail");
  return res.diagnostics;
}

describe("spec document structure", () => {
  test("minimal spec", () => {
    expect(valid("nodes:\n  docs: { service: aws-s3 }\n")).toEqual({
      direction: "left-to-right",
      groups: [],
      nodes: [{ id: "docs", service: "aws-s3" }],
      flows: [],
    });
  });

  test("keeps title and file order", () => {
    const spec = valid("title: T\nnodes:\n  zeta: { service: aws-s3 }\n  alpha: { service: aws-s3 }\n");
    expect(spec.title).toBe("T");
    expect(spec.nodes.map((n) => n.id)).toEqual(["zeta", "alpha"]);
  });

  test("id used for both a group and a node", () => {
    const errs = errors("groups:\n  storage: { label: Storage }\nnodes:\n  storage: { service: aws-s3 }\n");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toContain('"storage"');
    expect(errs[0]!.message).toContain("both a group and a node");
  });

  test("missing nodes", () => {
    const errs = errors("title: Empty\n");
    expect(errs[0]!.message).toBe('missing required field "nodes"');
  });

  test("invalid ids", () => {
    const errs = errors("nodes:\n  1st: { service: aws-s3 }\n");
    expect(errs[0]!.path).toBe("nodes.1st");
    expect(errs[0]!.message).toContain("invalid id");
  });
});

describe("direction", () => {
  test("defaults to left-to-right", () => {
    expect(valid("nodes:\n  a: { service: aws-s3 }\n").direction).toBe("left-to-right");
  });

  test("accepts all four directions", () => {
    for (const d of ["left-to-right", "right-to-left", "top-to-bottom", "bottom-to-top"]) {
      expect(valid(`direction: ${d}\nnodes:\n  a: { service: aws-s3 }\n`).direction).toBe(d);
    }
  });

  test("invalid direction lists allowed values", () => {
    const errs = errors("direction: diagonal\nnodes:\n  a: { service: aws-s3 }\n");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.path).toBe("direction");
    expect(errs[0]!.message).toBe('"direction" must be one of: left-to-right, right-to-left, top-to-bottom, bottom-to-top');
    expect(errs[0]!.line).toBe(1);
  });
});

describe("groups", () => {
  test("nested groups", () => {
    const spec = valid(
      "groups:\n  region: { service: aws-region }\n  vpc: { parent: region, service: aws-vpc }\n  subnet-a: { parent: vpc }\n" +
        "nodes:\n  fn: { service: aws-lambda, group: subnet-a }\n",
    );
    expect(spec.groups).toEqual([
      { id: "region", service: "aws-region" },
      { id: "vpc", parent: "region", service: "aws-vpc" },
      { id: "subnet-a", parent: "vpc" },
    ]);
  });

  test("group with no fields", () => {
    expect(valid("groups:\n  storage:\nnodes:\n  a: { service: aws-s3, group: storage }\n").groups).toEqual([{ id: "storage" }]);
  });

  test("group cycle", () => {
    const errs = errors("groups:\n  a: { parent: b }\n  b: { parent: a }\nnodes:\n  n: { service: aws-s3 }\n");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toBe("groups form a cycle: a -> b -> a");
  });

  test("self-parent is a cycle", () => {
    expect(errors("groups:\n  a: { parent: a }\nnodes:\n  n: { service: aws-s3 }\n")[0]!.message).toBe("groups form a cycle: a -> a");
  });

  test("unknown parent", () => {
    const errs = errors("groups:\n  vpc: { parent: regoin }\n  region: {}\nnodes:\n  n: { service: aws-s3 }\n");
    expect(errs[0]!.path).toBe("groups.vpc.parent");
    expect(errs[0]!.message).toContain('did you mean "region"');
  });

  test("node service used on a group", () => {
    const errs = errors("groups:\n  g: { service: aws-s3 }\nnodes:\n  n: { service: aws-s3 }\n");
    expect(errs[0]!.path).toBe("groups.g.service");
    expect(errs[0]!.message).toContain("can only be used on a node");
  });
});

describe("nodes", () => {
  test("label from catalog when omitted is resolved later; spec keeps it absent", () => {
    expect(valid("nodes:\n  docs: { service: aws-s3 }\n").nodes[0]).toEqual({ id: "docs", service: "aws-s3" });
  });

  test("unknown service suggests closest ids", () => {
    const errs = errors("nodes:\n  docs:\n    service: aws-s4\n");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.path).toBe("nodes.docs.service");
    expect(errs[0]!.message).toMatch(/^unknown service "aws-s4"; did you mean "aws-s3"/);
    expect(errs[0]!.line).toBe(3);
    expect(errs[0]!.column).toBe(14);
  });

  test("group-kind service used for a node", () => {
    const errs = errors("nodes:\n  net: { service: aws-vpc }\n");
    expect(errs[0]!.message).toBe('"aws-vpc" is a group type and can only be used on a group, not a node');
  });

  test("unknown group on a node", () => {
    expect(errors("nodes:\n  n: { service: aws-s3, group: nope }\n")[0]!.path).toBe("nodes.n.group");
  });
});

describe("flows", () => {
  test("numbered flow", () => {
    const spec = valid("nodes:\n  api: { service: aws-lambda }\n  llm: { service: aws-bedrock }\nflows:\n  - { from: api, to: llm, step: 2, label: prompt }\n");
    expect(spec.flows).toEqual([{ from: "api", to: "llm", step: 2, label: "prompt" }]);
  });

  test("flows may target groups", () => {
    valid("groups:\n  g: {}\nnodes:\n  a: { service: aws-s3 }\nflows:\n  - { from: a, to: g }\n");
  });

  test("flow to an undefined element", () => {
    const errs = errors("nodes:\n  api: { service: aws-lambda }\nflows:\n  - { from: api, to: cache }\n");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.path).toBe("flows[0].to");
  });

  test.each([["0"], ["two"], ["1.5"], ["-3"]])("invalid step %s", (step) => {
    const errs = errors(`nodes:\n  a: { service: aws-s3 }\n  b: { service: aws-s3 }\nflows:\n  - { from: a, to: b, step: ${step} }\n`);
    expect(errs).toHaveLength(1);
    expect(errs[0]!.path).toBe("flows[0].step");
    expect(errs[0]!.message).toContain("positive integer");
  });
});

describe("error reporting", () => {
  test("several errors at once, each with its own path", () => {
    const errs = errors(
      "nodes:\n  a: { service: aws-s4 }\n  b: { service: aws-s3 }\nflows:\n  - { from: b, to: cache }\n",
    );
    expect(errs.map((e) => e.path)).toEqual(["nodes.a.service", "flows[0].to"]);
  });

  test("shape and reference errors are reported together", () => {
    const errs = errors("nodes:\n  a: { service: aws-s4 }\n  b: { label: no service }\n");
    expect(errs.map((e) => e.path)).toEqual(["nodes.a.service", "nodes.b.service"]);
    expect(errs[1]!.message).toBe('missing required field "service"');
  });

  test("invalid YAML reports one error with line and column", () => {
    const errs = errors("nodes:\n  a: { service: aws-s3\n  b: [\n");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toMatch(/^invalid YAML/);
    expect(errs[0]!.line).toBeGreaterThan(0);
    expect(errs[0]!.column).toBeGreaterThan(0);
    expect(errs[0]!.source).toBe("spec.yaml");
  });

  test("duplicate keys are a YAML error", () => {
    expect(errors("nodes:\n  a: { service: aws-s3 }\n  a: { service: aws-s3 }\n")[0]!.message).toMatch(/^invalid YAML/);
  });

  test("unknown field is reported at the field", () => {
    const errs = errors("nodes:\n  a:\n    service: aws-s3\n    colour: red\n");
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatchObject({ path: "nodes.a.colour", message: 'unknown field "colour"', line: 4, column: 5 });
  });

  test("unknown top-level field", () => {
    expect(errors("nodez: {}\nnodes:\n  a: { service: aws-s3 }\n")[0]!.message).toBe('unknown field "nodez"');
  });
});

describe("docs/spec-format.md", () => {
  test("documented example is valid", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const doc = readFileSync(join(import.meta.dirname, "../docs/spec-format.md"), "utf8");
    const example = doc.match(/```yaml spec-example\n([\s\S]*?)```/)?.[1];
    expect(example).toBeDefined();
    const spec = valid(example!);
    expect(spec.nodes).toHaveLength(6);
    expect(spec.flows.find((f) => f.to === "llm")).toEqual({ from: "api", to: "llm", step: 3, label: "prompt" });
  });
});
