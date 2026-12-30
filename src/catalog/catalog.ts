import { z } from "zod";
import { fail, ok, type Diagnostic, type Result } from "../diagnostics.js";
import { issuesToDiagnostics } from "../spec/zod-issues.js";
import { parseYaml } from "../spec/yaml.js";
import { BUILTIN_CATALOG_YAML } from "./builtin.generated.js";

export const VENDORS = ["aws", "azure", "gcp", "generic"] as const;
export const KINDS = ["node", "group"] as const;
export type Vendor = (typeof VENDORS)[number];
export type Kind = (typeof KINDS)[number];

/** The id of the entry used for groups that name no service. */
export const DEFAULT_GROUP_SERVICE = "generic-container";

/** Default icon size for node entries that give none. */
export const DEFAULT_NODE_SIZE = { width: 64, height: 64 } as const;

const kebab = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be kebab-case (lowercase letters, digits and dashes)");

const entrySchema = z.strictObject({
  id: kebab,
  name: z.string().min(1),
  kind: z.enum(KINDS),
  vendor: z.enum(VENDORS),
  role: kebab,
  style: z.string().min(1),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
});

export interface CatalogEntry {
  id: string;
  name: string;
  kind: Kind;
  vendor: Vendor;
  role: string;
  /** draw.io style string. */
  style: string;
  /** Default size; for groups this is unused, since layout sizes groups. */
  width: number;
  height: number;
}

export interface CatalogFilter {
  vendor?: string;
  role?: string;
  kind?: string;
}

/** Text of a catalog file and the name to report problems under. */
export interface CatalogSource {
  text: string;
  name?: string;
}

export class Catalog {
  private readonly byId: Map<string, CatalogEntry>;

  constructor(entries: Iterable<CatalogEntry>) {
    this.byId = new Map();
    for (const e of entries) this.byId.set(e.id, e);
  }

  get(id: string): CatalogEntry | undefined {
    return this.byId.get(id);
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  get size(): number {
    return this.byId.size;
  }

  /** Entries matching every given filter, sorted by id. */
  list(filter: CatalogFilter = {}): CatalogEntry[] {
    return [...this.byId.values()]
      .filter(
        (e) =>
          (filter.vendor === undefined || e.vendor === filter.vendor) &&
          (filter.role === undefined || e.role === filter.role) &&
          (filter.kind === undefined || e.kind === filter.kind),
      )
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** A new catalog where entries of `other` replace entries with the same id. */
  merge(other: Iterable<CatalogEntry>): Catalog {
    return new Catalog([...this.byId.values(), ...other]);
  }
}

/** Parses one catalog file: `entries:` followed by a list of entries. */
export function parseCatalogFile(text: string, sourceName?: string): Result<CatalogEntry[]> {
  const parsed = parseYaml(text, sourceName);
  if (!parsed.ok) return parsed;
  const src = parsed.value;

  const fileShape = z.strictObject({ entries: z.array(z.unknown()) });
  const top = fileShape.safeParse(src.value ?? {}, { reportInput: true });
  if (!top.success) return fail(issuesToDiagnostics(top.error.issues, src));

  const diagnostics: Diagnostic[] = [];
  const entries: CatalogEntry[] = [];
  const firstIndex = new Map<string, number>();

  top.data.entries.forEach((raw, i) => {
    const id = typeof raw === "object" && raw !== null && "id" in raw ? String((raw as { id: unknown }).id) : undefined;
    const prefix = id !== undefined ? `entry "${id}": ` : `entry ${i + 1}: `;
    const res = entrySchema.safeParse(raw, { reportInput: true });
    if (!res.success) {
      diagnostics.push(...issuesToDiagnostics(res.error.issues, src, ["entries", i], prefix));
      return;
    }
    const e = res.data;
    const seen = firstIndex.get(e.id);
    if (seen !== undefined) {
      diagnostics.push(src.diagnostic(["entries", i, "id"], `${prefix}duplicate id; already defined by entry ${seen + 1}`));
      return;
    }
    firstIndex.set(e.id, i);
    const size = e.kind === "node" ? DEFAULT_NODE_SIZE : { width: 0, height: 0 };
    entries.push({
      id: e.id,
      name: e.name,
      kind: e.kind,
      vendor: e.vendor,
      role: e.role,
      style: e.style,
      width: e.width ?? size.width,
      height: e.height ?? size.height,
    });
  });

  return diagnostics.length > 0 ? fail(diagnostics) : ok(entries);
}

let builtinCache: Catalog | undefined;

/** The catalog that ships with archsmith. */
export function builtinCatalog(): Catalog {
  if (!builtinCache) {
    const res = parseCatalogFile(BUILTIN_CATALOG_YAML, "builtin.yaml");
    if (!res.ok) {
      const lines = res.diagnostics.map((d) => `${d.path}: ${d.message}`).join("\n");
      throw new Error(`built-in catalog is invalid:\n${lines}`);
    }
    builtinCache = new Catalog(res.value);
  }
  return builtinCache;
}

/**
 * The built-in catalog extended by user catalog files, applied in order: an
 * entry replaces any earlier entry with the same id. Reports every problem in
 * every file.
 */
export function loadCatalog(sources: readonly (CatalogSource | string)[] = []): Result<Catalog> {
  let catalog = builtinCatalog();
  const diagnostics: Diagnostic[] = [];
  sources.forEach((s, i) => {
    const source = typeof s === "string" ? { text: s, name: `catalog ${i + 1}` } : s;
    const res = parseCatalogFile(source.text, source.name);
    if (res.ok) catalog = catalog.merge(res.value);
    else diagnostics.push(...res.diagnostics);
  });
  return diagnostics.length > 0 ? fail(diagnostics) : ok(catalog);
}
