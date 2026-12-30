/** A problem found in a spec or catalog file, with its location. */
export interface Diagnostic {
  /** Path into the document, such as `nodes.docs.service` or `entries[3].role`. Empty for file-level errors. */
  path: string;
  message: string;
  /** Name of the source the problem is in (a file path, or a name given by the caller). */
  source?: string;
  /** 1-based line and column of the problem, when known. */
  line?: number;
  column?: number;
}

export type Result<T> = { ok: true; value: T } | { ok: false; diagnostics: Diagnostic[] };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail<T>(diagnostics: Diagnostic[]): Result<T> {
  return { ok: false, diagnostics };
}

/** Formats a diagnostic as `source:line:col path: message`. */
export function formatDiagnostic(d: Diagnostic): string {
  let where = d.source ?? "";
  if (d.line !== undefined) where += `:${d.line}:${d.column ?? 1}`;
  const head = [where, d.path].filter((s) => s.length > 0).join(" ");
  return head ? `${head}: ${d.message}` : d.message;
}

/** Thrown by APIs that return a value rather than a Result, carrying all diagnostics. */
export class ArchsmithError extends Error {
  readonly diagnostics: Diagnostic[];
  constructor(diagnostics: Diagnostic[]) {
    super(diagnostics.map(formatDiagnostic).join("\n"));
    this.name = "ArchsmithError";
    this.diagnostics = diagnostics;
  }
}
