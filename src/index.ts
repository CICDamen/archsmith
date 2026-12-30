import { loadCatalog, type CatalogSource } from "./catalog/catalog.js";
import { ArchsmithError, fail, ok, type Result } from "./diagnostics.js";
import { exportDrawio } from "./drawio/export.js";
import { layoutDiagram } from "./layout/layout.js";
import { resolveDiagram } from "./model/model.js";
import { parseSpec } from "./spec/spec.js";

export const VERSION = "0.1.0";

export interface RenderOptions {
  /** User catalog files as text, applied in order after the built-in catalog. */
  catalogs?: readonly (CatalogSource | string)[];
  /** Name to report spec problems under, such as the spec's file path. */
  sourceName?: string;
}

/** Renders a spec to a draw.io document, or returns every problem found in the spec and catalogs. */
export async function renderSpec(specText: string, options: RenderOptions = {}): Promise<Result<string>> {
  const catalog = loadCatalog(options.catalogs ?? []);
  if (!catalog.ok) return catalog;
  const spec = parseSpec(specText, catalog.value, options.sourceName);
  if (!spec.ok) return fail(spec.diagnostics);
  const laidOut = await layoutDiagram(resolveDiagram(spec.value, catalog.value));
  return ok(exportDrawio(laidOut));
}

/**
 * Renders a spec to a draw.io document. Throws an `ArchsmithError` carrying
 * every diagnostic if the spec or a catalog is invalid.
 */
export async function render(specText: string, options: RenderOptions = {}): Promise<string> {
  const res = await renderSpec(specText, options);
  if (!res.ok) throw new ArchsmithError(res.diagnostics);
  return res.value;
}

export { ArchsmithError, formatDiagnostic, type Diagnostic, type Result } from "./diagnostics.js";
export { Catalog, builtinCatalog, loadCatalog, parseCatalogFile, type CatalogEntry, type CatalogFilter, type CatalogSource, type Origin } from "./catalog/catalog.js";
export { flowElementId, specElements, type SpecElement } from "./spec/elements.js";
export { searchCatalog, type SearchOptions } from "./catalog/search.js";
export type { IconReader } from "./catalog/icons.js";
export { parseSpec, DIRECTIONS, type DiagramSpec, type Direction, type FlowSpec, type GroupSpec, type NodeSpec } from "./spec/spec.js";
export { resolveDiagram, type Diagram, type DiagramFlow, type DiagramGroup, type DiagramNode } from "./model/model.js";
export { layoutDiagram, type LaidOutDiagram } from "./layout/layout.js";
export { exportDrawio, cellId } from "./drawio/export.js";
