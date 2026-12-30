import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { VERSION } from "../src/index.js";
import { defaultOutputPath } from "../src/cli/commands.js";

const run = promisify(execFile);
const CLI = join(import.meta.dirname, "../dist/cli/main.js");

async function archsmith(args: string[], cwd: string) {
  try {
    const { stdout, stderr } = await run(process.execPath, [CLI, ...args], { cwd });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code: number; stdout: string; stderr: string };
    return { code: err.code, stdout: err.stdout, stderr: err.stderr };
  }
}

const GOOD = "title: T\nnodes:\n  docs: { service: aws-s3 }\n  fn: { service: aws-lambda }\nflows:\n  - { from: fn, to: docs }\n";
const BAD = "nodes:\n  docs: { service: aws-s4 }\nflows:\n  - { from: docs, to: cache }\n";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "archsmith-cli-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("default output path", () => {
  test.each([
    ["diagrams/checkout.arch.yaml", "diagrams/checkout.drawio"],
    ["checkout.yaml", "checkout.drawio"],
    ["checkout.yml", "checkout.drawio"],
    ["checkout.arch.yml", "checkout.drawio"],
    ["checkout.arch", "checkout.drawio"],
    ["checkout", "checkout.drawio"],
  ])("%s -> %s", (spec, out) => {
    expect(defaultOutputPath(spec)).toBe(out);
  });
});

describe("archsmith render", () => {
  test("default output path next to the spec", async () => {
    mkdirSync(join(dir, "diagrams"));
    writeFileSync(join(dir, "diagrams/checkout.arch.yaml"), GOOD);
    const res = await archsmith(["render", "diagrams/checkout.arch.yaml"], dir);
    expect(res.code).toBe(0);
    expect(readFileSync(join(dir, "diagrams/checkout.drawio"), "utf8")).toMatch(/^<mxfile host="archsmith">/);
    expect(res.stderr).toContain("diagrams/checkout.drawio");
  });

  test("explicit output path creates the directory", async () => {
    writeFileSync(join(dir, "checkout.yaml"), GOOD);
    const res = await archsmith(["render", "checkout.yaml", "--output", "out/checkout.drawio"], dir);
    expect(res.code).toBe(0);
    expect(existsSync(join(dir, "out/checkout.drawio"))).toBe(true);
  });

  test("--output - writes to standard output and creates no file", async () => {
    writeFileSync(join(dir, "checkout.yaml"), GOOD);
    const res = await archsmith(["render", "checkout.yaml", "-o", "-"], dir);
    expect(res.code).toBe(0);
    expect(res.stdout).toMatch(/^<mxfile host="archsmith">/);
    expect(existsSync(join(dir, "checkout.drawio"))).toBe(false);
  });

  test("user catalog with --catalog, repeatable, later file wins", async () => {
    writeFileSync(join(dir, "spec.yaml"), "nodes:\n  gw: { service: litellm }\n");
    const entry = (name: string) => `entries:\n  - { id: litellm, name: ${name}, kind: node, vendor: generic, role: ai-gateway, style: 'rounded=1;' }\n`;
    writeFileSync(join(dir, "a.yaml"), entry("First"));
    writeFileSync(join(dir, "b.yaml"), entry("Second"));
    const res = await archsmith(["render", "spec.yaml", "--catalog", "a.yaml", "--catalog", "b.yaml", "-o", "-"], dir);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('value="Second"');
  });
});

describe("render errors", () => {
  test("invalid spec: every error with location on stderr, exit 1, no file", async () => {
    writeFileSync(join(dir, "bad.arch.yaml"), BAD);
    const res = await archsmith(["render", "bad.arch.yaml"], dir);
    expect(res.code).toBe(1);
    expect(res.stdout).toBe("");
    const lines = res.stderr.trim().split("\n");
    expect(lines).toEqual([
      expect.stringMatching(/^bad\.arch\.yaml:2:20 nodes\.docs\.service: unknown service "aws-s4"/),
      expect.stringMatching(/^bad\.arch\.yaml:4:23 flows\[0\]\.to: "cache" is not a defined node or group/),
    ]);
    expect(existsSync(join(dir, "bad.drawio"))).toBe(false);
  });

  test("an existing output is left untouched on failure", async () => {
    writeFileSync(join(dir, "bad.arch.yaml"), BAD);
    writeFileSync(join(dir, "bad.drawio"), "previous good drawing");
    const res = await archsmith(["render", "bad.arch.yaml"], dir);
    expect(res.code).toBe(1);
    expect(readFileSync(join(dir, "bad.drawio"), "utf8")).toBe("previous good drawing");
  });

  test("missing spec file", async () => {
    const res = await archsmith(["render", "nope.yaml"], dir);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("nope.yaml: cannot read spec: file not found");
  });

  test("missing catalog file", async () => {
    writeFileSync(join(dir, "spec.yaml"), GOOD);
    const res = await archsmith(["render", "spec.yaml", "--catalog", "missing.yaml"], dir);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("missing.yaml: cannot read catalog file: file not found");
    expect(existsSync(join(dir, "spec.drawio"))).toBe(false);
  });

  test("invalid catalog file is reported with its name", async () => {
    writeFileSync(join(dir, "spec.yaml"), GOOD);
    writeFileSync(join(dir, "mine.yaml"), "entries:\n  - { id: x, name: X, kind: node, vendor: generic, style: s }\n");
    const res = await archsmith(["render", "spec.yaml", "--catalog", "mine.yaml"], dir);
    expect(res.code).toBe(1);
    expect(res.stderr).toMatch(/^mine\.yaml:2:5 entries\[0\]\.role: entry "x": missing required field "role"/);
  });
});

describe("archsmith catalog list", () => {
  test("filter by role", async () => {
    const res = await archsmith(["catalog", "list", "--role", "llm-endpoint"], dir);
    expect(res.code).toBe(0);
    const ids = res.stdout.trim().split("\n").slice(1).map((l) => l.split(/\s+/)[0]);
    expect(ids).toEqual(["aws-bedrock", "azure-openai", "gcp-vertex-ai"]);
    expect(res.stdout.split("\n")[0]).toMatch(/^ID\s+KIND\s+VENDOR\s+ROLE\s+NAME$/);
  });

  test("JSON output shape, sorted by id, with filters", async () => {
    const res = await archsmith(["catalog", "list", "--json", "--vendor", "azure", "--kind", "group"], dir);
    expect(res.code).toBe(0);
    const rows = JSON.parse(res.stdout) as Record<string, string>[];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(Object.keys(r)).toEqual(["id", "kind", "vendor", "role", "name"]);
      expect(r).toMatchObject({ vendor: "azure", kind: "group" });
    }
    expect(rows.map((r) => r.id)).toEqual(rows.map((r) => r.id).sort());
  });

  test("includes user catalog entries", async () => {
    writeFileSync(join(dir, "mine.yaml"), "entries:\n  - { id: litellm, name: LiteLLM, kind: node, vendor: generic, role: ai-gateway, style: s }\n");
    const res = await archsmith(["catalog", "list", "--role", "ai-gateway", "--json", "--catalog", "mine.yaml"], dir);
    expect(JSON.parse(res.stdout)).toEqual([{ id: "litellm", kind: "node", vendor: "generic", role: "ai-gateway", name: "LiteLLM" }]);
  });

  test("a vendor with no entries points to --all and search", async () => {
    const res = await archsmith(["catalog", "list", "--vendor", "oracle"], dir);
    expect(res.code).toBe(0);
    expect(res.stderr).toContain("add --all to include the vendor icon packs");
  });

  test("leaves out the vendor icon packs unless --all is given", async () => {
    const own = JSON.parse((await archsmith(["catalog", "list", "--vendor", "aws", "--json"], dir)).stdout) as { id: string }[];
    const all = JSON.parse((await archsmith(["catalog", "list", "--vendor", "aws", "--json", "--all"], dir)).stdout) as { id: string }[];
    expect(own.map((r) => r.id)).not.toContain("aws-memorydb-for-redis");
    expect(all.map((r) => r.id)).toContain("aws-memorydb-for-redis");
    expect(all.length).toBeGreaterThan(500);
  });
});

describe("archsmith catalog search", () => {
  test("finds a cache, best first", async () => {
    const res = await archsmith(["catalog", "search", "redis", "cache", "--vendor", "azure", "--limit", "3"], dir);
    expect(res.code).toBe(0);
    const ids = res.stdout.trim().split("\n").slice(1).map((l) => l.split(/\s+/)[0]);
    expect(ids[0]).toBe("azure-cache-redis");
    expect(ids.length).toBeLessThanOrEqual(3);
  });

  test("JSON output and user catalog entries", async () => {
    writeFileSync(join(dir, "mine.yaml"), "entries:\n  - { id: snowflake, name: Snowflake, kind: node, vendor: snowflake, role: data-warehouse, tags: [warehouse], style: s }\n");
    const res = await archsmith(["catalog", "search", "warehouse", "--json", "--catalog", "mine.yaml"], dir);
    expect(res.code).toBe(0);
    const rows = JSON.parse(res.stdout) as { id: string }[];
    expect(rows[0]).toEqual({ id: "snowflake", kind: "node", vendor: "snowflake", role: "data-warehouse", name: "Snowflake" });
  });

  test("no match exits 1", async () => {
    const res = await archsmith(["catalog", "search", "zzzzqqq"], dir);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("no catalog entries match");
  });

  test("a bad limit is refused", async () => {
    const res = await archsmith(["catalog", "search", "queue", "--limit", "0"], dir);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("--limit");
  });
});

describe("icon files", () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5"/></svg>';

  test("are read relative to the catalog file and embedded", async () => {
    mkdirSync(join(dir, "team/logos"), { recursive: true });
    writeFileSync(join(dir, "team/logos/snowflake.svg"), SVG);
    writeFileSync(join(dir, "team/catalog.yaml"), "entries:\n  - { id: snowflake, name: Snowflake, kind: node, vendor: snowflake, role: data-warehouse, icon: logos/snowflake.svg }\n");
    writeFileSync(join(dir, "spec.yaml"), "title: T\nnodes:\n  wh: { service: snowflake }\n");
    const res = await archsmith(["render", "spec.yaml", "--catalog", "team/catalog.yaml"], dir);
    expect(res.code).toBe(0);
    expect(readFileSync(join(dir, "spec.drawio"), "utf8")).toContain(`image=data:image/svg+xml,${Buffer.from(SVG).toString("base64")}`);
  });

  test("a missing icon file is reported with the catalog and entry", async () => {
    writeFileSync(join(dir, "catalog.yaml"), "entries:\n  - { id: snowflake, name: Snowflake, kind: node, vendor: snowflake, role: data-warehouse, icon: nope.svg }\n");
    writeFileSync(join(dir, "spec.yaml"), "title: T\nnodes:\n  wh: { service: snowflake }\n");
    const res = await archsmith(["render", "spec.yaml", "--catalog", "catalog.yaml"], dir);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain('catalog.yaml:2:');
    expect(res.stderr).toContain('entry "snowflake": cannot read icon "nope.svg": file not found');
  });
});

describe("help and version", () => {
  test("--version prints the package version", async () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));
    const res = await archsmith(["--version"], dir);
    expect(res.code).toBe(0);
    expect(res.stdout.trim()).toBe(pkg.version);
    expect(VERSION).toBe(pkg.version);
  });

  test("--help lists the commands", async () => {
    const res = await archsmith(["--help"], dir);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("render");
    expect(res.stdout).toContain("catalog");
  });

  test("render --help describes the options", async () => {
    const res = await archsmith(["render", "--help"], dir);
    expect(res.code).toBe(0);
    for (const s of ["<spec-file>", "--output", "--catalog"]) expect(res.stdout).toContain(s);
  });
});
