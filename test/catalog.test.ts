import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { builtinCatalog, loadCatalog, parseCatalogFile } from "../src/catalog/index.js";
import { BUILTIN_CATALOG_YAML } from "../src/catalog/builtin.generated.js";

const entry = (fields: Record<string, unknown>) =>
  "entries:\n" +
  "  - " +
  Object.entries({ id: "litellm", name: "LiteLLM", kind: "node", vendor: "generic", role: "ai-gateway", style: "rounded=1;", ...fields })
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join("\n    ") +
  "\n";

describe("catalog file parsing", () => {
  test("valid entry with default node size", () => {
    const res = parseCatalogFile(entry({}));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toEqual([
      {
        id: "litellm",
        name: "LiteLLM",
        kind: "node",
        vendor: "generic",
        role: "ai-gateway",
        style: "rounded=1;",
        width: 64,
        height: 64,
        tags: [],
        origin: "user",
      },
    ]);
  });

  test("entry missing a role names the entry and the field", () => {
    const res = parseCatalogFile(entry({ role: undefined }), "mine.yaml");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostics).toHaveLength(1);
    const d = res.diagnostics[0]!;
    expect(d.message).toBe('entry "litellm": missing required field "role"');
    expect(d.source).toBe("mine.yaml");
    expect(d.line).toBe(2);
  });

  test("any kebab-case vendor is allowed", () => {
    const res = parseCatalogFile(entry({ vendor: "snowflake" }));
    expect(res.ok && res.value[0]!.vendor).toBe("snowflake");
  });

  test("vendor must be kebab-case", () => {
    const res = parseCatalogFile(entry({ vendor: "Snow Flake" }));
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostics[0]!.path).toBe("entries[0].vendor");
  });

  test("duplicate ids within one file", () => {
    const text = entry({}) + entry({}).replace("entries:\n", "");
    const res = parseCatalogFile(text);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostics[0]!.path).toBe("entries[1].id");
    expect(res.diagnostics[0]!.message).toContain("duplicate id");
  });

  test("reports every broken entry, and unknown fields", () => {
    const text = entry({ role: undefined }) + entry({ id: "other", colour: "red" }).replace("entries:\n", "");
    const res = parseCatalogFile(text);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostics.map((d) => d.path)).toEqual(["entries[0].role", "entries[1].colour"]);
    expect(res.diagnostics[1]!.message).toBe('entry "other": unknown field "colour"');
  });
});

describe("catalog merging and filtering", () => {
  test("adding a service", () => {
    const res = loadCatalog([entry({})]);
    expect(res.ok && res.value.get("litellm")?.role).toBe("ai-gateway");
  });

  test("overriding a built-in style replaces the whole entry", () => {
    const res = loadCatalog([entry({ id: "aws-s3", style: "mine;" })]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.get("aws-s3")).toMatchObject({ style: "mine;", name: "LiteLLM", role: "ai-gateway" });
    expect(builtinCatalog().get("aws-s3")!.style).not.toBe("mine;");
  });

  test("later file wins", () => {
    const res = loadCatalog([entry({ name: "first" }), entry({ name: "second" })]);
    expect(res.ok && res.value.get("litellm")?.name).toBe("second");
  });

  test("errors from several files are all reported", () => {
    const res = loadCatalog([
      { text: entry({ role: undefined }), name: "a.yaml" },
      { text: entry({ kind: "edge" }), name: "b.yaml" },
    ]);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.diagnostics.map((d) => d.source)).toEqual(["a.yaml", "b.yaml"]);
  });

  test("filters by vendor, role and kind, sorted by id", () => {
    const cat = builtinCatalog();
    const llm = cat.list({ role: "llm-endpoint" }).map((e) => e.id);
    expect(llm).toEqual([...llm].sort());
    expect(llm).toEqual(expect.arrayContaining(["aws-bedrock", "azure-openai"]));
    expect(cat.list({ kind: "group", vendor: "aws" }).every((e) => e.kind === "group" && e.vendor === "aws")).toBe(true);
  });
});

describe("built-in catalog", () => {
  test("embedded copy matches builtin.yaml", () => {
    const onDisk = readFileSync(join(import.meta.dirname, "../src/catalog/builtin.yaml"), "utf8");
    expect(BUILTIN_CATALOG_YAML).toBe(onDisk);
  });

  test("loads without errors", () => {
    expect(builtinCatalog().size).toBeGreaterThanOrEqual(30);
  });

  test("covers object storage for aws, azure and gcp", () => {
    const vendors = builtinCatalog().list({ role: "object-storage" }).map((e) => e.vendor);
    expect(vendors).toEqual(expect.arrayContaining(["aws", "azure", "gcp"]));
  });

  test("has a generic container group", () => {
    expect(builtinCatalog().get("generic-container")).toMatchObject({ kind: "group", vendor: "generic" });
  });

  test("every group style is a draw.io container", () => {
    for (const g of builtinCatalog().list({ kind: "group" })) expect(g.style).toContain("container=1");
  });
});

describe("docs/catalog.md", () => {
  test("example user catalog loads", () => {
    const doc = readFileSync(join(import.meta.dirname, "../docs/catalog.md"), "utf8");
    const example = doc.match(/```yaml catalog-example\n([\s\S]*?)```/)?.[1];
    expect(example).toBeDefined();
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const readIcon = (path: string) => (path === "logos/snowflake.svg" ? { data: svg } : { error: "file not found" });
    const res = loadCatalog([{ text: example!, name: "example.yaml", readIcon }]);
    expect(res.ok ? [] : res.diagnostics).toEqual([]);
    if (res.ok) expect(res.value.get("landing-zone")?.kind).toBe("group");
    if (res.ok) expect(res.value.get("snowflake")?.style).toContain("image=data:image/svg+xml,");
  });
});
