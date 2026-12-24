import { z } from "zod";
import type { Catalog } from "../catalog/catalog.js";
import { fail, ok, type Diagnostic, type Result } from "../diagnostics.js";
import { didYouMean } from "./suggest.js";
import { parseYaml, type PathSegment, type YamlSource } from "./yaml.js";
import { issuesToDiagnostics } from "./zod-issues.js";

export const DIRECTIONS = ["left-to-right", "right-to-left", "top-to-bottom", "bottom-to-top"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export interface GroupSpec {
  id: string;
  label?: string;
  parent?: string;
  service?: string;
}

export interface NodeSpec {
  id: string;
  service: string;
  label?: string;
  group?: string;
}

export interface FlowSpec {
  from: string;
  to: string;
  label?: string;
  step?: number;
}

/** A validated diagram spec. Groups, nodes and flows keep the order they have in the file. */
export interface DiagramSpec {
  title?: string;
  direction: Direction;
  groups: GroupSpec[];
  nodes: NodeSpec[];
  flows: FlowSpec[];
}

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const ID_MESSAGE = "ids must start with a letter and contain only letters, digits, '_', '.' and '-'";

const text = z.string().min(1);
const stepSchema = z.unknown().superRefine((v, ctx) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) {
    ctx.addIssue({ code: "custom", message: `"step" must be a positive integer, got ${JSON.stringify(v)}` });
  }
});

const topSchema = z.strictObject({
  title: text.optional(),
  direction: z.enum(DIRECTIONS).optional(),
  groups: z.record(z.string(), z.unknown()).nullable().optional(),
  nodes: z.record(z.string(), z.unknown()),
  flows: z.array(z.unknown()).nullable().optional(),
});
const groupSchema = z.strictObject({ label: text.optional(), parent: text.optional(), service: text.optional() });
const nodeSchema = z.strictObject({ service: text, label: text.optional(), group: text.optional() });
const flowSchema = z.strictObject({ from: text, to: text, label: text.optional(), step: stepSchema.optional() });

/**
 * Parses and validates a diagram spec against a catalog. Reports every problem
 * found, each with its path and (when known) line and column.
 */
export function parseSpec(textIn: string, catalog: Catalog, sourceName?: string): Result<DiagramSpec> {
  const parsed = parseYaml(textIn, sourceName);
  if (!parsed.ok) return parsed;
  const src = parsed.value;
  const diags: Diagnostic[] = [];

  const top = topSchema.safeParse(src.value ?? {}, { reportInput: true });
  if (!top.success) diags.push(...issuesToDiagnostics(top.error.issues, src));
  if (!isMap(src.value)) return fail(sortDiagnostics(diags));
  // Keep checking the sections that have the right shape, so all problems show up at once.
  const raw = src.value;
  const sectionMap = (v: unknown) => (isMap(v) ? v : {});

  const groups: GroupSpec[] = [];
  const nodes: NodeSpec[] = [];
  const flows: FlowSpec[] = [];

  const checkId = (path: PathSegment[], id: string) => {
    if (!ID_PATTERN.test(id)) diags.push(src.diagnostic(path, `invalid id "${id}": ${ID_MESSAGE}`));
  };

  for (const [id, value] of Object.entries(sectionMap(raw.groups))) {
    checkId(["groups", id], id);
    const res = groupSchema.safeParse(value ?? {}, { reportInput: true });
    if (res.success) groups.push({ id, ...res.data });
    else diags.push(...issuesToDiagnostics(res.error.issues, src, ["groups", id]));
  }
  for (const [id, value] of Object.entries(sectionMap(raw.nodes))) {
    checkId(["nodes", id], id);
    const res = nodeSchema.safeParse(value ?? {}, { reportInput: true });
    if (res.success) nodes.push({ id, ...res.data });
    else diags.push(...issuesToDiagnostics(res.error.issues, src, ["nodes", id]));
  }
  const rawFlows = Array.isArray(raw.flows) ? raw.flows : [];
  rawFlows.forEach((value, i) => {
    const res = flowSchema.safeParse(value, { reportInput: true });
    if (res.success) flows.push({ ...res.data, step: res.data.step as number | undefined });
    else diags.push(...issuesToDiagnostics(res.error.issues, src, ["flows", i]));
  });

  // Cross-reference checks. Indexes refer to the original positions so paths stay right.
  const groupIds = new Set(Object.keys(sectionMap(raw.groups)));
  const nodeIds = new Set(Object.keys(sectionMap(raw.nodes)));
  crossCheck(src, catalog, groups, nodes, rawFlows, groupIds, nodeIds, diags);

  if (diags.length > 0) return fail(sortDiagnostics(diags));
  return ok({
    title: raw.title as string | undefined,
    direction: (raw.direction as Direction | undefined) ?? "left-to-right",
    groups: groups.map(stripUndefined),
    nodes: nodes.map(stripUndefined),
    flows: flows.map(stripUndefined),
  });
}

function crossCheck(
  src: YamlSource,
  catalog: Catalog,
  groups: GroupSpec[],
  nodes: NodeSpec[],
  rawFlows: unknown[],
  groupIds: Set<string>,
  nodeIds: Set<string>,
  diags: Diagnostic[],
): void {
  const nodeServices = catalog.list({ kind: "node" }).map((e) => e.id);
  const groupServices = catalog.list({ kind: "group" }).map((e) => e.id);

  for (const id of nodeIds) {
    if (groupIds.has(id)) {
      diags.push(src.diagnostic(["nodes", id], `id "${id}" is used by both a group and a node; ids must be unique`));
    }
  }

  for (const g of groups) {
    if (g.parent !== undefined && !groupIds.has(g.parent)) {
      diags.push(src.diagnostic(["groups", g.id, "parent"], `unknown group "${g.parent}"${didYouMean(g.parent, groupIds)}`));
    }
    if (g.service !== undefined) {
      const entry = catalog.get(g.service);
      if (!entry) {
        diags.push(src.diagnostic(["groups", g.id, "service"], `unknown group service "${g.service}"${didYouMean(g.service, groupServices)}`));
      } else if (entry.kind !== "group") {
        diags.push(src.diagnostic(["groups", g.id, "service"], `"${g.service}" is a node service and can only be used on a node, not a group`));
      }
    }
  }

  // Cycles in the group tree: walk each parent chain; report each cycle once.
  const parentOf = new Map(groups.filter((g) => g.parent !== undefined).map((g) => [g.id, g.parent!]));
  const reported = new Set<string>();
  for (const g of groups) {
    const chain: string[] = [g.id];
    let cur = parentOf.get(g.id);
    while (cur !== undefined && !chain.includes(cur)) {
      chain.push(cur);
      cur = parentOf.get(cur);
    }
    if (cur === undefined) continue;
    const cycle = chain.slice(chain.indexOf(cur));
    const key = [...cycle].sort().join("|");
    if (reported.has(key)) continue;
    reported.add(key);
    const first = [...cycle].sort()[0]!;
    const ordered = [...cycle.slice(cycle.indexOf(first)), ...cycle.slice(0, cycle.indexOf(first)), first];
    diags.push(src.diagnostic(["groups", first, "parent"], `groups form a cycle: ${ordered.join(" -> ")}`));
  }

  for (const n of nodes) {
    const entry = catalog.get(n.service);
    if (!entry) {
      diags.push(src.diagnostic(["nodes", n.id, "service"], `unknown service "${n.service}"${didYouMean(n.service, nodeServices)}`));
    } else if (entry.kind !== "node") {
      diags.push(src.diagnostic(["nodes", n.id, "service"], `"${n.service}" is a group type and can only be used on a group, not a node`));
    }
    if (n.group !== undefined && !groupIds.has(n.group)) {
      diags.push(src.diagnostic(["nodes", n.id, "group"], `unknown group "${n.group}"${didYouMean(n.group, groupIds)}`));
    }
  }

  const elements = new Set([...groupIds, ...nodeIds]);
  rawFlows.forEach((f, i) => {
    if (typeof f !== "object" || f === null) return;
    for (const end of ["from", "to"] as const) {
      const ref = (f as Record<string, unknown>)[end];
      if (typeof ref === "string" && ref.length > 0 && !elements.has(ref)) {
        diags.push(src.diagnostic(["flows", i, end], `"${ref}" is not a defined node or group${didYouMean(ref, elements)}`));
      }
    }
  });
}

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function sortDiagnostics(diags: Diagnostic[]): Diagnostic[] {
  return [...diags].sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0));
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
