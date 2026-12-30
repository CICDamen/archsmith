import { describe, expect, test } from "vitest";
import { createChatTools, numberLines, type ChatToolContext } from "../src/cli/chat-tools.js";

const SPEC = "title: T\nnodes:\n  docs: { service: aws-s3 }\n  api: { service: aws-lambda }\n";
const USER_CATALOG = `entries:
  - id: litellm
    name: LiteLLM proxy
    kind: node
    vendor: generic
    role: llm-gateway
    style: "rounded=1;html=1;"
`;

function setup(text = SPEC, catalogs = [{ text: USER_CATALOG, name: "team.yaml" }]) {
  const state = { text, sets: [] as string[], started: [] as string[] };
  const ctx: ChatToolContext = {
    getText: () => state.text,
    setText: (t) => {
      state.text = t;
      state.sets.push(t);
    },
    getCatalogs: () => catalogs,
    sourceName: "spec.arch.yaml",
    onToolStart: (name) => state.started.push(name),
  };
  const tools = Object.fromEntries(createChatTools(ctx).map((t) => [t.name, t]));
  const run = async (name: string, input: unknown) => String(await tools[name]!.run(input as never));
  return { state, tools, run };
}

describe("chat tools", () => {
  test("offers exactly the spec and catalog tools", () => {
    const { tools } = setup();
    expect(Object.keys(tools).sort()).toEqual(["find_service", "list_catalog", "read_spec", "replace_in_spec", "write_spec"]);
  });

  test("read_spec returns numbered lines", async () => {
    const { run, state } = setup();
    expect(await run("read_spec", {})).toBe(numberLines(SPEC));
    expect(numberLines("a\nb\n")).toBe("1\ta\n2\tb");
    expect(state.started).toEqual(["read_spec"]);
  });

  test("read_spec reports an empty spec", async () => {
    expect(await setup("  \n").run("read_spec", {})).toBe("The spec is empty.");
  });

  test("replace_in_spec applies a unique edit and reports validity", async () => {
    const { run, state } = setup();
    const out = await run("replace_in_spec", { old_text: "service: aws-lambda", new_text: "service: aws-rds" });
    expect(out).toContain("valid and renders");
    expect(state.text).toContain("api: { service: aws-rds }");
    expect(state.sets).toHaveLength(1);
  });

  test("replace_in_spec treats replacement text literally", async () => {
    const { run, state } = setup();
    await run("replace_in_spec", { old_text: "title: T", new_text: "title: $& $1" });
    expect(state.text.startsWith("title: $& $1\n")).toBe(true);
  });

  test("replace_in_spec refuses a missing or ambiguous passage without editing", async () => {
    const { run, state } = setup();
    expect(await run("replace_in_spec", { old_text: "nope", new_text: "x" })).toMatch(/not found/);
    expect(await run("replace_in_spec", { old_text: "service: aws-", new_text: "x" })).toMatch(/occurs 2 times/);
    expect(state.sets).toEqual([]);
  });

  test("an edit naming an unknown service returns the problem with a suggestion", async () => {
    const { run, state } = setup();
    const out = await run("replace_in_spec", { old_text: "aws-lambda", new_text: "aws-lamda" });
    expect(out).toMatch(/1 problem/);
    expect(out).toContain('did you mean "aws-lambda"');
    expect(out).toContain("spec.arch.yaml");
    expect(state.text).toContain("aws-lamda");
  });

  test("write_spec replaces the whole text and validates it with the user catalog", async () => {
    const { run, state } = setup();
    const next = "nodes:\n  gw: { service: litellm }\n";
    expect(await run("write_spec", { text: next })).toContain("valid and renders");
    expect(state.text).toBe(next);
  });

  test("list_catalog includes user catalog entries and filters", async () => {
    const { run } = setup();
    const all = await run("list_catalog", {});
    expect(all).toContain("litellm\tnode\tgeneric\tllm-gateway\tLiteLLM proxy");
    expect(all).toContain("aws-s3\t");
    const aws = await run("list_catalog", { vendor: "aws", query: "s3" });
    expect(aws).toContain("aws-s3\t");
    expect(aws).not.toContain("litellm");
    expect(await run("list_catalog", { query: "zzz-nothing" })).toContain("No catalog entries match. Try find_service");
  });

  test("list_catalog leaves out the vendor icon packs", async () => {
    const { run } = setup();
    expect(await run("list_catalog", { vendor: "aws" })).not.toContain("aws-memorydb-for-redis");
  });

  test("find_service searches the packs, best first, with the layer of each entry", async () => {
    const { run, state } = setup();
    const out = await run("find_service", { query: "memorydb redis", vendor: "aws" });
    const rows = out.split("\n");
    expect(rows[0]).toBe("id\tkind\tvendor\trole\tname\tfrom");
    expect(rows[1]).toMatch(/^aws-memorydb-for-redis\tnode\taws\t.*\ticon pack$/);
    expect(rows.length).toBeLessThanOrEqual(16);
    expect(state.started).toContain("find_service");
  });

  test("find_service ranks the user's entries first and reports no match", async () => {
    const { run } = setup();
    expect((await run("find_service", { query: "litellm gateway" })).split("\n")[1]).toMatch(/^litellm\t.*\tuser catalog$/);
    expect(await run("find_service", { query: "zzzzqqq" })).toContain("No catalog entries match");
  });

  test("list_catalog reports catalog problems", async () => {
    const { run } = setup(SPEC, [{ text: "entries: 3\n", name: "bad.yaml" }]);
    expect(await run("list_catalog", {})).toMatch(/bad\.yaml/);
  });
});
