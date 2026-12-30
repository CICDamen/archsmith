import { PACKS_JSON } from "./packs.generated.js";
import type { CatalogEntry, Kind } from "./catalog.js";

/** One pack file as written by scripts/harvest-drawio.mjs. */
interface PackFile {
  vendor: string;
  source: string;
  entries: { id: string; name: string; kind: Kind; vendor: string; role: string; style: string; width?: number; height?: number; tags?: string[] }[];
}

let cache: CatalogEntry[] | undefined;

/** Every entry of the vendor icon packs, harvested from draw.io's sidebar libraries. */
export function packEntries(): CatalogEntry[] {
  if (!cache) {
    cache = PACKS_JSON.flatMap((json) =>
      (JSON.parse(json) as PackFile).entries.map(
        (e): CatalogEntry => ({
          id: e.id,
          name: e.name,
          kind: e.kind,
          vendor: e.vendor,
          role: e.role,
          style: e.style,
          width: e.width ?? 0,
          height: e.height ?? 0,
          tags: e.tags ?? [],
          origin: "pack",
        }),
      ),
    );
  }
  return cache;
}
