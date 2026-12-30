import type { Catalog, CatalogEntry, Origin } from "./catalog.js";

export interface SearchOptions {
  vendor?: string;
  kind?: string;
  /** Most results to return; 20 if not given. */
  limit?: number;
}

const LAYER_RANK: Record<Origin, number> = { user: 0, builtin: 1, pack: 2 };

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** How well one query word matches an entry; 0 for no match. */
function wordScore(word: string, e: CatalogEntry): number {
  if (e.id === word) return 8;
  const idParts = e.id.split("-");
  let best = 0;
  if (idParts.includes(word)) best = 6;
  else if (words(e.name).includes(word)) best = 4;
  else if (e.tags.some((t) => t.toLowerCase() === word)) best = 2;
  else if (e.role.split("-").includes(word) || e.vendor === word) best = 1;
  else if (word.length >= 3 && (e.id.includes(word) || e.name.toLowerCase().includes(word))) best = 1;
  return best;
}

/**
 * Entries from every layer that match the query words, best first: by total
 * score, then by how many words matched, then user entries before built-in
 * ones before pack icons, then by id.
 */
export function searchCatalog(catalog: Catalog, query: string, options: SearchOptions = {}): CatalogEntry[] {
  const qs = [...new Set(words(query))];
  if (qs.length === 0) return [];
  const filter: { vendor?: string; kind?: string } = {};
  if (options.vendor !== undefined) filter.vendor = options.vendor;
  if (options.kind !== undefined) filter.kind = options.kind;
  const scored = catalog
    .list(filter)
    .map((e) => {
      const scores = qs.map((q) => wordScore(q, e));
      return { e, score: scores.reduce((a, b) => a + b, 0), hits: scores.filter((s) => s > 0).length };
    })
    .filter((x) => x.score > 0);
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.hits - a.hits ||
      LAYER_RANK[a.e.origin] - LAYER_RANK[b.e.origin] ||
      (a.e.id < b.e.id ? -1 : a.e.id > b.e.id ? 1 : 0),
  );
  return scored.slice(0, options.limit ?? 20).map((x) => x.e);
}
