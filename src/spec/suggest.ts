/** Levenshtein distance between two strings. */
export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j]!;
      prev[j] = Math.min(up + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length]!;
}

/** Up to `limit` candidates within `maxDistance` edits of `word`, closest first. */
export function suggest(word: string, candidates: Iterable<string>, limit = 3, maxDistance = 3): string[] {
  return [...candidates]
    .map((c) => ({ c, d: editDistance(word, c) }))
    .filter((x) => x.d <= maxDistance)
    .sort((x, y) => x.d - y.d || (x.c < y.c ? -1 : 1))
    .slice(0, limit)
    .map((x) => x.c);
}

export function didYouMean(word: string, candidates: Iterable<string>): string {
  const s = suggest(word, candidates);
  return s.length > 0 ? `; did you mean ${s.map((x) => `"${x}"`).join(", ")}?` : "";
}
