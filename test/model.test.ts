import { describe, expect, test } from "vitest";
import { builtinCatalog } from "../src/catalog/index.js";
import { ancestorGroups, resolveDiagram } from "../src/model/index.js";
import { parseSpec } from "../src/spec/index.js";

const catalog = builtinCatalog();
function diagram(text: string) {
  const res = parseSpec(text, catalog);
  if (!res.ok) throw new Error(JSON.stringify(res.diagnostics));
  return resolveDiagram(res.value, catalog);
}

describe("resolveDiagram", () => {
  test("default label, style, size and role from the catalog", () => {
    const d = diagram("nodes:\n  docs: { service: aws-s3 }\n  api: { service: aws-lambda, label: Checkout API }\n");
    const s3 = catalog.get("aws-s3")!;
    expect(d.nodes[0]).toEqual({
      id: "docs", label: "Amazon S3", service: "aws-s3", vendor: "aws", role: "object-storage",
      style: s3.style, width: s3.width, height: s3.height,
    });
    expect(d.nodes[1]!.label).toBe("Checkout API");
  });

  test("default group appearance and labels", () => {
    const d = diagram(
      "groups:\n  storage: { label: Storage }\n  misc: {}\n  net: { service: aws-vpc }\nnodes:\n  a: { service: aws-s3, group: storage }\n",
    );
    const generic = catalog.get("generic-container")!;
    expect(d.groups[0]).toMatchObject({ id: "storage", label: "Storage", service: "generic-container", style: generic.style, role: "container" });
    expect(d.groups[1]!.label).toBe("misc");
    expect(d.groups[2]).toMatchObject({ label: "VPC", service: "aws-vpc", role: "virtual-network" });
    expect(d.nodes[0]!.group).toBe("storage");
  });

  test("nested groups come out parent first", () => {
    const d = diagram(
      "groups:\n  subnet: { parent: vpc }\n  other: {}\n  vpc: { parent: region }\n  region: {}\nnodes:\n  fn: { service: aws-lambda, group: subnet }\n",
    );
    expect(d.groups.map((g) => g.id)).toEqual(["other", "region", "vpc", "subnet"]);
    expect(ancestorGroups(d, "fn")).toEqual(["subnet", "vpc", "region"]);
    expect(ancestorGroups(d, "vpc")).toEqual(["region"]);
  });

  test("flows get an index among flows with the same endpoints", () => {
    const d = diagram(
      "nodes:\n  a: { service: aws-s3 }\n  b: { service: aws-s3 }\nflows:\n  - { from: a, to: b }\n  - { from: b, to: a, step: 1 }\n  - { from: a, to: b, label: again }\n",
    );
    expect(d.flows).toEqual([
      { from: "a", to: "b", index: 0 },
      { from: "b", to: "a", index: 0, step: 1 },
      { from: "a", to: "b", index: 1, label: "again" },
    ]);
  });
});
