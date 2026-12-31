// Which diagram a page load opens, and the addresses that name diagrams.

export interface DiagramEntry {
  name: string;
  title: string | null;
  mtime: number;
}

export interface DiagramList {
  /** "file" for a studio started on one spec, which can't create or delete diagrams. */
  mode: "file" | "workspace";
  /** Newest first. */
  diagrams: DiagramEntry[];
}

/** The page address that opens a diagram. */
export function diagramAddress(name: string): string {
  return `/?d=${encodeURIComponent(name)}`;
}

/** The diagram a page address names, if any. */
export function requestedDiagram(search: string): string | undefined {
  const name = new URLSearchParams(search).get("d");
  return name ? name : undefined;
}

export type StartChoice = { kind: "open"; name: string } | { kind: "redirect"; name: string } | { kind: "empty" };

/**
 * Opens the requested diagram when it exists. Otherwise moves to the newest
 * diagram, or shows the empty workspace when there is none.
 */
export function startDiagram(requested: string | undefined, list: DiagramList): StartChoice {
  if (requested !== undefined && list.diagrams.some((d) => d.name === requested)) return { kind: "open", name: requested };
  const newest = list.diagrams[0];
  return newest ? { kind: "redirect", name: newest.name } : { kind: "empty" };
}
