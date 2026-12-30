import { describe, expect, test } from "vitest";
import { builtinCatalog, loadCatalog, parseCatalogFile, searchCatalog, type IconReader } from "../src/catalog/index.js";
import { renderSpec } from "../src/index.js";

const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const files: Record<string, Uint8Array> = { "logos/snowflake.svg": SVG, "logo.png": PNG, "fake.png": SVG };
const reader: IconReader = (path) => (files[path] ? { data: files[path]! } : { error: "file not found" });

const iconEntry = (fields: string) =>
  `entries:\n  - { id: snowflake, name: Snowflake, kind: node, vendor: snowflake, role: data-warehouse, ${fields} }\n`;

describe("catalog layers", () => {
  test("pack entries are in the shipped catalog", () => {
    expect(builtinCatalog().get("aws-elasticache")).toMatchObject({ origin: "builtin", role: "cache" });
    expect(builtinCatalog().get("aws-managed-streaming-for-kafka")).toMatchObject({ origin: "pack", vendor: "aws", kind: "node" });
    expect(builtinCatalog().size).toBeGreaterThan(2000);
  });

  test("a built-in entry refines the pack icon with the same id", () => {
    const sqs = builtinCatalog().get("aws-sqs")!;
    expect(sqs).toMatchObject({ origin: "builtin", role: "messaging" });
    expect(sqs.style).toContain("resIcon=mxgraph.aws4.sqs");
  });

  test("user entries replace pack and built-in entries", () => {
    const res = loadCatalog([iconEntry("style: 'rounded=1;'").replaceAll("snowflake", "aws-sqs")]);
    expect(res.ok && res.value.get("aws-sqs")).toMatchObject({ origin: "user", style: "rounded=1;" });
  });

  test("origins filter separates the layers", () => {
    const cat = builtinCatalog();
    const own = cat.list({ origins: ["builtin", "user"] });
    expect(own.every((e) => e.origin !== "pack")).toBe(true);
    expect(own.length).toBeLessThan(100);
  });

  test("a spec can use a pack icon", async () => {
    const res = await renderSpec("title: t\nnodes:\n  q: { service: aws-managed-streaming-for-kafka }\n");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value).toContain("mxgraph.aws4.managed_streaming_for_kafka");
  });

  test("an unknown service suggests pack ids", async () => {
    const res = await renderSpec("title: t\nnodes:\n  q: { service: aws-memorydb-for-redi }\n");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.diagnostics[0]!.message).toContain('"aws-memorydb-for-redis"');
  });
});

describe("icons", () => {
  test("a file icon is embedded as a draw.io data URI", () => {
    const res = parseCatalogFile(iconEntry("icon: logos/snowflake.svg"), "team.yaml", { readIcon: reader });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const style = res.value[0]!.style;
    expect(style).toMatch(/^image;/);
    expect(style).toContain(`image=data:image/svg+xml,${btoa(new TextDecoder().decode(SVG))};`);
  });

  test("a style given with an icon is appended", () => {
    const res = parseCatalogFile(iconEntry("icon: logo.png, style: 'fontColor=#ff0000;'"), "t.yaml", { readIcon: reader });
    expect(res.ok && res.value[0]!.style).toMatch(/image=data:image\/png,[A-Za-z0-9+/=]+;fontColor=#ff0000;$/);
  });

  test("an https icon is referenced", () => {
    const res = parseCatalogFile(iconEntry("icon: 'https://example.com/logo.svg'"));
    expect(res.ok && res.value[0]!.style).toContain("image=https://example.com/logo.svg;");
  });

  test.each([
    ["icon: logos/missing.svg", 'cannot read icon "logos/missing.svg": file not found'],
    ["icon: logo.gif", "must be an .svg, .png or .jpg file"],
    ["icon: fake.png", "is not a valid .png file"],
    ["icon: 'http://example.com/a.svg'", "must be a file path or an https URL"],
  ])("%s is an error naming the entry", (fields, message) => {
    const res = parseCatalogFile(iconEntry(fields), "t.yaml", { readIcon: reader });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostics[0]!.path).toBe("entries[0].icon");
    expect(res.diagnostics[0]!.message).toContain('entry "snowflake"');
    expect(res.diagnostics[0]!.message).toContain(message);
  });

  test("a file icon needs a catalog read from disk", () => {
    const res = parseCatalogFile(iconEntry("icon: logos/snowflake.svg"));
    expect(!res.ok && res.diagnostics[0]!.message).toContain("icon files need a catalog read from disk");
  });

  test("an icon larger than 1 MB is refused", () => {
    const big = new Uint8Array(1024 * 1024 + 1).fill(0x20);
    big.set(SVG);
    const res = parseCatalogFile(iconEntry("icon: big.svg"), "t.yaml", { readIcon: () => ({ data: big }) });
    expect(!res.ok && res.diagnostics[0]!.message).toContain("larger than 1 MB");
  });

  test("groups can't have icons, and every entry needs a style or an icon", () => {
    const group = parseCatalogFile(iconEntry("icon: logo.png").replace("kind: node", "kind: group"), "t.yaml", { readIcon: reader });
    expect(!group.ok && group.diagnostics.map((d) => d.message).join()).toContain("icons are for nodes");
    const bare = parseCatalogFile(iconEntry("tags: [x]"));
    expect(!bare.ok && bare.diagnostics[0]!.message).toContain("needs a style or an icon");
  });

  test("a spec renders with a file icon", async () => {
    const res = await renderSpec("title: t\nnodes:\n  wh: { service: snowflake }\n", {
      catalogs: [{ text: iconEntry("icon: logos/snowflake.svg"), name: "team.yaml", readIcon: reader }],
    });
    expect(res.ok && res.value).toContain("image=data:image/svg+xml,");
  });
});

describe("search", () => {
  test("finds a queue by common name", () => {
    const ids = searchCatalog(builtinCatalog(), "queue", { vendor: "aws", limit: 5 }).map((e) => e.id);
    expect(ids).toContain("aws-sqs");
  });

  test("finds a cache across words", () => {
    const ids = searchCatalog(builtinCatalog(), "redis cache", { vendor: "azure", limit: 3 }).map((e) => e.id);
    expect(ids[0]).toBe("azure-cache-redis");
  });

  test("user entries rank above pack entries on equal matches", () => {
    const cat = loadCatalog(["entries:\n  - { id: kafka-cluster, name: Kafka cluster, kind: node, vendor: confluent, role: messaging, tags: [kafka, streaming], style: s }\n"]);
    if (!cat.ok) throw new Error("bad catalog");
    const ids = searchCatalog(cat.value, "kafka").map((e) => e.id);
    expect(ids[0]).toBe("kafka-cluster");
    expect(ids).toContain("aws-managed-streaming-for-kafka");
  });

  test("filters by kind and honours the limit", () => {
    const groups = searchCatalog(builtinCatalog(), "vpc", { kind: "group", limit: 2 });
    expect(groups.length).toBeLessThanOrEqual(2);
    expect(groups.every((e) => e.kind === "group")).toBe(true);
  });

  test("no words, no results", () => {
    expect(searchCatalog(builtinCatalog(), "  ")).toEqual([]);
    expect(searchCatalog(builtinCatalog(), "zzzzqqq")).toEqual([]);
  });
});
