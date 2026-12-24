import { XMLParser, XMLValidator } from "fast-xml-parser";
import { describe, expect, test } from "vitest";
import { builtinCatalog } from "../src/catalog/index.js";
import { exportDrawio, plainTextStyle } from "../src/drawio/index.js";
import { element, escapeAttr } from "../src/drawio/xml.js";
import { ArchsmithError, render, renderSpec } from "../src/index.js";
import { laidOut } from "./helpers.js";

type Cell = Record<string, any>;

function cellsOf(xml: string): Map<string, Cell> {
  expect(XMLValidator.validate(xml)).toBe(true);
  const parsed = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", isArray: (name) => ["mxCell", "mxPoint"].includes(name) }).parse(xml);
  const cells: Cell[] = parsed.mxfile.diagram.mxGraphModel.root.mxCell;
  return new Map(cells.map((c) => [c.id, c]));
}

const SPEC = `
title: Checkout AI assistant
groups:
  compute: { label: Compute }
  storage: { label: Storage }
  vnet: { service: azure-vnet, parent: storage }
nodes:
  api: { service: aws-lambda, label: Checkout API, group: compute }
  llm: { service: azure-openai, group: compute }
  docs: { service: aws-s3, label: Product docs, group: vnet }
  ext: { service: external-system }
flows:
  - { from: api, to: llm, step: 2, label: prompt }
  - { from: api, to: docs, label: read }
  - { from: ext, to: api }
  - { from: ext, to: api, step: 12 }
`;

describe("XML writer", () => {
  test("escapes special characters in attributes", () => {
    expect(escapeAttr(`R&D <beta> "core" it's\nnext\tline`)).toBe("R&amp;D &lt;beta&gt; &quot;core&quot; it&#39;s&#10;next&#9;line");
  });

  test("keeps attribute order and skips undefined", () => {
    expect(element("a", [["z", "1"], ["skip", undefined], ["b", 2.5]])).toBe('<a z="1" b="2.5"/>');
  });

  test("special characters round-trip through an XML parser", () => {
    const label = `R&D <beta> "core"\nline 2`;
    const xml = element("mxCell", [["id", "x"], ["value", label]]);
    const parsed = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", processEntities: true, htmlEntities: true }).parse(xml);
    expect(parsed.mxCell.value).toBe(label);
  });

  test("labels are plain text", () => {
    expect(plainTextStyle("shape=x;html=1;whiteSpace=wrap;")).toBe("shape=x;html=0;whiteSpace=wrap;");
    expect(plainTextStyle("shape=x")).toBe("shape=x;html=0;");
  });
});

describe("draw.io export", () => {
  test("groups are containers, nodes their children, with catalog styles and stable ids", async () => {
    const cells = cellsOf(exportDrawio(await laidOut(SPEC)));
    expect(cells.get("0")).toEqual({ id: "0" });
    expect(cells.get("1")).toEqual({ id: "1", parent: "0" });
    expect(cells.get("g:compute")).toMatchObject({ value: "Compute", vertex: "1", parent: "1" });
    expect(cells.get("g:compute")!.style).toContain("container=1");
    expect(cells.get("g:vnet")).toMatchObject({ parent: "g:storage", value: "Virtual network" });
    const api = cells.get("n:api")!;
    expect(api).toMatchObject({ value: "Checkout API", vertex: "1", parent: "g:compute" });
    expect(api.style).toBe(plainTextStyle(builtinCatalog().get("aws-lambda")!.style));
    expect(api.style).toContain("resIcon=mxgraph.aws4.lambda");
    expect(cells.get("n:llm")!.value).toBe("Azure OpenAI");
    expect(cells.get("n:docs")!.parent).toBe("g:vnet");
    expect(cells.get("n:ext")!.parent).toBe("1");
    const geo = api.mxGeometry;
    expect(geo).toMatchObject({ as: "geometry" });
    expect(Number(geo.width)).toBe(64);
  });

  test("flows: orthogonal edges with pinned ends, common parent, labels, stable ids", async () => {
    const cells = cellsOf(exportDrawio(await laidOut(SPEC)));
    const inGroup = cells.get("f:api->llm#0")!;
    expect(inGroup).toMatchObject({ edge: "1", parent: "g:compute", source: "n:api", target: "n:llm", value: "prompt" });
    expect(inGroup.style).toContain("edgeStyle=orthogonalEdgeStyle");
    expect(inGroup.style).toMatch(/exitX=[\d.]+;exitY=[\d.]+;.*entryX=[\d.]+;entryY=[\d.]+/);
    const crossGroup = cells.get("f:api->docs#0")!;
    expect(crossGroup).toMatchObject({ parent: "1", value: "read" });
    expect(cells.get("f:ext->api#0")!.value).toBe("");
    expect(cells.get("f:ext->api#1")).toBeDefined();
  });

  test("bend points are relative to the flow's parent group", async () => {
    const d = await laidOut(SPEC);
    const cells = cellsOf(exportDrawio(d));
    for (const f of d.flows) {
      const cell = cells.get(`f:${f.from}->${f.to}#${f.index}`)!;
      const points: Cell[] = cell.mxGeometry.Array?.mxPoint ?? [];
      const bends = f.route.slice(1, -1);
      expect(points).toHaveLength(bends.length);
      const origin = f.parent ? d.groups.find((g) => g.id === f.parent)!.absolute : { x: 0, y: 0 };
      points.forEach((p, i) => {
        expect(Number(p.x)).toBe(bends[i]!.x - origin.x);
        expect(Number(p.y)).toBe(bends[i]!.y - origin.y);
      });
    }
  });

  test("step markers are children of their flow; no marker without a step", async () => {
    const cells = cellsOf(exportDrawio(await laidOut(SPEC)));
    const marker = cells.get("f:api->llm#0:step")!;
    expect(marker).toMatchObject({ value: "2", vertex: "1", connectable: "0", parent: "f:api->llm#0" });
    expect(marker.style).toContain("ellipse");
    expect(marker.mxGeometry).toMatchObject({ relative: "1" });
    expect(cells.has("f:api->docs#0:step")).toBe(false);
    expect(cells.get("f:ext->api#1:step")!.value).toBe("12");
  });

  test("uncompressed single page named after the title", async () => {
    const xml = exportDrawio(await laidOut(SPEC));
    expect(xml).toMatch(/^<mxfile host="archsmith">\n  <diagram id="archsmith-page-1" name="Checkout AI assistant">\n    <mxGraphModel /);
    expect(xml.match(/<diagram /g)).toHaveLength(1);
    expect(xml).not.toMatch(/modified=|etag=/);
  });

  test("untitled diagrams get a default page name", async () => {
    expect(exportDrawio(await laidOut("nodes:\n  a: { service: aws-s3 }\n"))).toContain('name="Page-1"');
  });

  test("special characters in labels survive", async () => {
    const xml = exportDrawio(await laidOut(`nodes:\n  a: { service: generic-service, label: 'R&D <beta> "core"' }\n`));
    expect(xml).toContain('value="R&amp;D &lt;beta&gt; &quot;core&quot;"');
    const cell = cellsOf(xml).get("n:a")!;
    expect(cell.style).toContain("html=0");
  });

  test("two renders are byte-identical", async () => {
    expect(await render(SPEC)).toBe(await render(SPEC));
  });

  test("adding a node keeps existing ids", async () => {
    const before = [...cellsOf(await render(SPEC)).keys()];
    const after = new Set(cellsOf(await render(SPEC.replace("nodes:\n", "nodes:\n  extra: { service: aws-s3 }\n"))).keys());
    for (const id of before) expect(after.has(id), id).toBe(true);
    expect(after.has("n:extra")).toBe(true);
  });
});

describe("library API", () => {
  test("render() turns a spec string into a draw.io document", async () => {
    const xml = await render("nodes:\n  docs: { service: litellm }\n", {
      catalogs: ["entries:\n  - { id: litellm, name: LiteLLM, kind: node, vendor: generic, role: ai-gateway, style: 'rounded=1;' }\n"],
    });
    expect(cellsOf(xml).get("n:docs")!.value).toBe("LiteLLM");
  });

  test("render() throws with every diagnostic", async () => {
    const err = await render("nodes:\n  a: { service: aws-s4 }\n  b: { service: nope }\n", { sourceName: "x.yaml" }).catch((e) => e);
    expect(err).toBeInstanceOf(ArchsmithError);
    expect((err as ArchsmithError).diagnostics).toHaveLength(2);
    expect((err as ArchsmithError).message).toMatch(/^x\.yaml:2:17 nodes\.a\.service: unknown service "aws-s4"/);
  });

  test("renderSpec() reports catalog errors too", async () => {
    const res = await renderSpec("nodes:\n  a: { service: aws-s3 }\n", { catalogs: [{ text: "entries: [ { id: x } ]\n", name: "mine.yaml" }] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.diagnostics.every((d) => d.source === "mine.yaml")).toBe(true);
  });
});
