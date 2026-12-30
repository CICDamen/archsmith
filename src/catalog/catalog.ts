import { z } from "zod";
import { fail, ok, type Diagnostic, type Result } from "../diagnostics.js";
import { issuesToDiagnostics } from "../spec/zod-issues.js";
import { parseYaml } from "../spec/yaml.js";
import { BUILTIN_CATALOG_YAML } from "./builtin.generated.js";
import { iconStyle, type IconReader } from "./icons.js";
import { packEntries } from "./packs.js";

/** Vendors archsmith ships entries for. Catalog files may use any other kebab-case vendor. */
export const VENDORS = ["aws", "azure", "gcp", "kubernetes", "alibaba", "cloudflare", "salesforce", "generic"] as const;
export const KINDS = ["node", "group"] as const;
export type Kind = (typeof KINDS)[number];

/** Where an entry comes from, lowest layer first: a vendor icon pack, the built-in catalog, or a user catalog file. */
export const ORIGINS = ["pack", "builtin", "user"] as const;
export type Origin = (typeof ORIGINS)[number];

/** The id of the entry used for groups that name no service. */
export const DEFAULT_GROUP_SERVICE = "generic-container";

/** Default icon size for node entries that give none. */
export const DEFAULT_NODE_SIZE = { width: 64, height: 64 } as const;

const kebab = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be kebab-case (lowercase letters, digits and dashes)");

export const entrySchema = z
  .strictObject({
    id: kebab,
    name: z.string().min(1),
    kind: z.enum(KINDS),
    vendor: kebab,
    role: kebab,
    style: z.string().min(1).optional(),
    icon: z.string().min(1).optional(),
    tags: z.array(z.string().min(1)).optional(),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
  })
  .superRefine((e, ctx) => {
    if (e.style === undefined && e.icon === undefined) ctx.addIssue({ code: "custom", message: "needs a style or an icon", path: ["style"] });
    if (e.icon !== undefined && e.kind === "group") ctx.addIssue({ code: "custom", message: "icons are for nodes; give groups a style", path: ["icon"] });
  });

export interface CatalogEntry {
  id: string;
  name: string;
  kind: Kind;
  vendor: string;
  role: string;
  /** draw.io style string; for icon entries, the image style with the icon embedded. */
  style: string;
  /** Default size; for groups this is unused, since layout sizes groups. */
  width: number;
  height: number;
  /** Search words, besides the id, name, role and vendor. */
  tags: string[];
  origin: Origin;
}

export interface CatalogFilter {
  vendor?: string;
  role?: string;
  kind?: string;
  /** Only entries from these layers. */
  origins?: readonly Origin[];
}

/** Text of a catalog file and the name to report problems under. */
export interface CatalogSource {
  text: string;
  name?: string;
  /** Reads an icon file named by an entry, relative to this catalog file. Without it, only https icons work. */
  readIcon?: IconReader;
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
          (filter.kind === undefined || e.kind === filter.kind) &&
          (filter.origins === undefined || filter.origins.includes(e.origin)),
      )
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** A new catalog where entries of `other` replace entries with the same id. */
  merge(other: Iterable<CatalogEntry>): Catalog {
    return new Catalog([...this.byId.values(), ...other]);
  }
}

export interface ParseCatalogOptions {
  readIcon?: IconReader;
  /** The layer the entries belong to; `user` unless given. */
  origin?: Origin;
}

/** Parses one catalog file: `entries:` followed by a list of entries. */
export function parseCatalogFile(text: string, sourceName?: string, options: ParseCatalogOptions = {}): Result<CatalogEntry[]> {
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
    let style = e.style ?? "";
    if (e.icon !== undefined) {
      const icon = iconStyle(e.icon, options.readIcon);
      if ("error" in icon) {
        diagnostics.push(src.diagnostic(["entries", i, "icon"], `${prefix}${icon.error}`));
        return;
      }
      style = icon.style + style;
    }
    const size = e.kind === "node" ? DEFAULT_NODE_SIZE : { width: 0, height: 0 };
    entries.push({
      id: e.id,
      name: e.name,
      kind: e.kind,
      vendor: e.vendor,
      role: e.role,
      style,
      width: e.width ?? size.width,
      height: e.height ?? size.height,
      tags: e.tags ?? [],
      origin: options.origin ?? "user",
    });
  });

  return diagnostics.length > 0 ? fail(diagnostics) : ok(entries);
}

let builtinCache: Catalog | undefined;

/** The catalog that ships with archsmith: the vendor icon packs, refined by the built-in entries. */
export function builtinCatalog(): Catalog {
  if (!builtinCache) {
    const res = parseCatalogFile(BUILTIN_CATALOG_YAML, "builtin.yaml", { origin: "builtin" });
    if (!res.ok) {
      const lines = res.diagnostics.map((d) => `${d.path}: ${d.message}`).join("\n");
      throw new Error(`built-in catalog is invalid:\n${lines}`);
    }
    builtinCache = new Catalog(packEntries()).merge(res.value);
  }
  return builtinCache;
}

/**
 * The shipped catalog extended by user catalog files, applied in order: an
 * entry replaces any earlier entry with the same id. Reports every problem in
 * every file.
 */
export function loadCatalog(sources: readonly (CatalogSource | string)[] = []): Result<Catalog> {
  let catalog = builtinCatalog();
  const diagnostics: Diagnostic[] = [];
  sources.forEach((s, i) => {
    const source: CatalogSource = typeof s === "string" ? { text: s, name: `catalog ${i + 1}` } : s;
    const res = parseCatalogFile(source.text, source.name, source.readIcon ? { readIcon: source.readIcon } : {});
    if (res.ok) catalog = catalog.merge(res.value);
    else diagnostics.push(...res.diagnostics);
  });
  return diagnostics.length > 0 ? fail(diagnostics) : ok(catalog);
}
