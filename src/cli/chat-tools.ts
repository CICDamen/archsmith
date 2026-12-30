import * as z from "zod/v4";
import { loadCatalog, type CatalogEntry, type CatalogSource } from "../catalog/catalog.js";
import { searchCatalog } from "../catalog/search.js";
import { formatDiagnostic } from "../diagnostics.js";
import { renderSpec } from "../index.js";

/** What the chat tools need from the studio. None of it touches the file system. */
export interface ChatToolContext {
  /** The spec text the turn works on. */
  getText(): string;
  /** Replaces the spec text the turn works on; the studio forwards it to the editor. */
  setText(text: string): void;
  /** The user catalog files, read fresh, in startup order. */
  getCatalogs(): CatalogSource[];
  /** Name to report spec problems under: the spec path. */
  sourceName: string;
  /** Called when a tool starts, with a short label for the chat. */
  onToolStart?(name: string, label: string): void;
}

export function numberLines(text: string): string {
  const lines = text.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  const width = String(lines.length).length;
  return lines.map((line, i) => `${String(i + 1).padStart(width)}\t${line}`).join("\n");
}

/** Validates spec text exactly as `archsmith render` does and describes the result for the model. */
export async function checkSpec(text: string, ctx: Pick<ChatToolContext, "getCatalogs" | "sourceName">): Promise<string> {
  const res = await renderSpec(text, { catalogs: ctx.getCatalogs(), sourceName: ctx.sourceName });
  if (res.ok) return "The spec is valid and renders.";
  const lines = res.diagnostics.map((d) => `- ${formatDiagnostic(d)}`);
  return `The spec has ${res.diagnostics.length} problem(s):\n${lines.join("\n")}`;
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + needle.length)) count++;
  return count;
}

const listCatalogInput = z.object({
  vendor: z.string().optional().describe("Only entries from this vendor, e.g. aws, azure, gcp or generic."),
  role: z.string().optional().describe("Only entries with this role, e.g. llm-endpoint or object-storage."),
  kind: z.enum(["node", "group"]).optional().describe("Only nodes (services) or only groups (boundaries, containers)."),
  query: z.string().optional().describe("Case-insensitive text to match in the id, name or role."),
});

const findServiceInput = z.object({
  query: z.string().min(1).describe("Words describing the service, e.g. 'redis cache', 'message queue', 'kafka', 'cosmos db'."),
  vendor: z.string().optional().describe("Only entries from this vendor, e.g. aws, azure, gcp, kubernetes or a user vendor."),
  kind: z.enum(["node", "group"]).optional().describe("Only nodes (services) or only groups (boundaries, containers)."),
});

/** Most entries find_service returns. */
export const FIND_SERVICE_LIMIT = 15;

const ORIGIN_LABEL = { user: "user catalog", builtin: "built-in", pack: "icon pack" } as const;

function table(entries: CatalogEntry[], withOrigin: boolean): string {
  const head = `id\tkind\tvendor\trole\tname${withOrigin ? "\tfrom" : ""}`;
  const rows = entries.map((e) => `${e.id}\t${e.kind}\t${e.vendor}\t${e.role}\t${e.name}${withOrigin ? `\t${ORIGIN_LABEL[e.origin]}` : ""}`);
  return [head, ...rows].join("\n");
}

/** A chat tool, independent of the backend that offers it to the model. */
export interface ChatTool {
  name: string;
  description: string;
  input: z.ZodObject<z.ZodRawShape>;
  /** Stream the input as it is generated: set for tools that take a whole spec or a long passage. */
  eagerInput?: boolean;
  /** Validates `input` against the schema, then runs the tool. */
  run(input: unknown): Promise<string>;
}

function defineTool<S extends z.ZodRawShape>(def: {
  name: string;
  description: string;
  input: z.ZodObject<S>;
  eagerInput?: boolean;
  run(args: z.infer<z.ZodObject<S>>): string | Promise<string>;
}): ChatTool {
  return {
    name: def.name,
    description: def.description,
    input: def.input as unknown as z.ZodObject<z.ZodRawShape>,
    ...(def.eagerInput ? { eagerInput: true } : {}),
    run: async (input) => def.run(def.input.parse(input)),
  };
}

/** The tools a chat turn may use: read and edit the spec text, and look up the catalog. */
export function createChatTools(ctx: ChatToolContext): ChatTool[] {
  const readSpec = defineTool({
    name: "read_spec",
    description:
      "Read the current diagram spec (YAML) with line numbers. Line numbers are for orientation only; never include them in edits.",
    input: z.object({}),
    run: () => {
      ctx.onToolStart?.("read_spec", "Reading spec");
      const text = ctx.getText();
      return text.trim() === "" ? "The spec is empty." : numberLines(text);
    },
  });

  const replaceInSpec = defineTool({
    name: "replace_in_spec",
    description:
      "Replace one exact passage of the spec with new text. old_text must appear exactly once in the spec, including indentation; include surrounding lines to make it unique. Returns whether the spec is valid after the edit, with every problem found.",
    input: z.object({
      old_text: z.string().min(1).describe("The exact text to replace. Must occur exactly once."),
      new_text: z.string().describe("The text to put in its place. Empty deletes old_text."),
    }),
    eagerInput: true,
    run: async ({ old_text, new_text }) => {
      ctx.onToolStart?.("replace_in_spec", "Editing spec");
      const text = ctx.getText();
      const count = countOccurrences(text, old_text);
      if (count === 0) return "Error: old_text was not found in the spec. Read the spec again and copy the passage exactly.";
      if (count > 1) return `Error: old_text occurs ${count} times. Include more surrounding lines so it occurs exactly once.`;
      const next = text.replace(old_text, () => new_text);
      ctx.setText(next);
      return `Edit applied. ${await checkSpec(next, ctx)}`;
    },
  });

  const writeSpec = defineTool({
    name: "write_spec",
    description:
      "Replace the whole spec with new YAML. Use only for large restructurings or an empty spec; prefer replace_in_spec for targeted changes. Returns whether the spec is valid, with every problem found.",
    input: z.object({ text: z.string().describe("The complete new spec YAML.") }),
    eagerInput: true,
    run: async ({ text }) => {
      ctx.onToolStart?.("write_spec", "Rewriting spec");
      ctx.setText(text);
      return `Spec replaced. ${await checkSpec(text, ctx)}`;
    },
  });

  const listCatalog = defineTool({
    name: "list_catalog",
    description:
      "List the built-in and user catalog entries (common services, groups and the user's own entries), with id, name, kind, vendor and role. It leaves out the vendor icon packs; search those with find_service. Use the id as `service:` in the spec. Filter to keep results short.",
    input: listCatalogInput,
    run: ({ vendor, role, kind, query }) => {
      ctx.onToolStart?.("list_catalog", "Looking up services");
      const catalog = loadCatalog(ctx.getCatalogs());
      if (!catalog.ok) return `The catalog has problems:\n${catalog.diagnostics.map((d) => `- ${formatDiagnostic(d)}`).join("\n")}`;
      const filter: { vendor?: string; role?: string; kind?: string } = {};
      if (vendor) filter.vendor = vendor;
      if (role) filter.role = role;
      if (kind) filter.kind = kind;
      const q = query?.toLowerCase();
      const entries = catalog.value
        .list({ ...filter, origins: ["builtin", "user"] })
        .filter((e) => !q || [e.id, e.name, e.role].some((s) => s.toLowerCase().includes(q)));
      return entries.length === 0 ? "No catalog entries match. Try find_service, which also searches the vendor icon packs." : table(entries, false);
    },
  });

  const findService = defineTool({
    name: "find_service",
    description: `Search every catalog entry by words: the user's catalog files, the built-in catalog, and the vendor icon packs (thousands of draw.io icons for AWS, Azure, GCP, Kubernetes, Alibaba Cloud, Cloudflare and Salesforce). Returns at most ${FIND_SERVICE_LIMIT} entries, best match first. Use the id as \`service:\` in the spec.`,
    input: findServiceInput,
    run: ({ query, vendor, kind }) => {
      ctx.onToolStart?.("find_service", `Searching for “${query}”`);
      const catalog = loadCatalog(ctx.getCatalogs());
      if (!catalog.ok) return `The catalog has problems:\n${catalog.diagnostics.map((d) => `- ${formatDiagnostic(d)}`).join("\n")}`;
      const options: { vendor?: string; kind?: string; limit: number } = { limit: FIND_SERVICE_LIMIT };
      if (vendor) options.vendor = vendor;
      if (kind) options.kind = kind;
      const entries = searchCatalog(catalog.value, query, options);
      return entries.length === 0 ? "No catalog entries match. Try other words, or drop the vendor filter." : table(entries, true);
    },
  });

  return [readSpec, replaceInSpec, writeSpec, listCatalog, findService];
}
