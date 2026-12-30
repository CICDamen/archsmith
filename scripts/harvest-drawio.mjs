#!/usr/bin/env bun
// Builds the icon packs in src/catalog/packs/ from draw.io's own sidebar
// libraries, at the draw.io release pinned below. Run it after changing the
// release or the library list:
//
//   bun scripts/harvest-drawio.mjs            # download the sidebar files
//   bun scripts/harvest-drawio.mjs --from DIR # use Sidebar-*.js files in DIR
//
// Each library file is run in a sandbox with a stand-in for draw.io's Sidebar
// class that records every shape the library would add to the sidebar.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

export const DRAWIO_VERSION = "v33.0.9";

/**
 * One pack per vendor, built from these draw.io sidebar files. When files share
 * a vendor, an icon from an earlier file wins over one with the same id later.
 * IBM Cloud is left out: its sidebar builds shapes from cells, not styles.
 */
export const PACKS = [
  { vendor: "aws", files: ["AWS4"] },
  { vendor: "azure", files: ["Azure2"] },
  { vendor: "gcp", files: ["GCP3", "GCPIcons"] },
  { vendor: "kubernetes", files: ["Kubernetes"] },
  { vendor: "alibaba", files: ["AlibabaCloud"] },
  { vendor: "cloudflare", files: ["Cloudflare"] },
  { vendor: "salesforce", files: ["Salesforce"] },
];

/** Sidebar sections that hold arrows, illustrations or page furniture rather than service icons. */
const SKIP_CATEGORY = /arrow|illustration|path|text|label|template|zone|connector|legend|chart|line|^categories$/i;

/** Styles whose label draw.io already puts below the shape (matches labelBelow in src/layout/layout.ts). */
const LABEL_BELOW = /(^|;)verticalLabelPosition=bottom(;|$)|^image;|(^|;)shape=image(;|$)/;

/** Icons are scaled to fit this box, keeping their aspect ratio, so packs from different vendors line up. */
const ICON_BOX = 64;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function slug(s) {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** The part of a style that names the icon, which makes a short, stable id. */
function iconKey(style) {
  const res = /resIcon=mxgraph\.[a-z0-9]+\.([a-z0-9_]+)/i.exec(style);
  if (res) return res[1];
  const pr = /prIcon=([a-z0-9_]+)/i.exec(style);
  if (pr) return pr[1];
  const img = /image=img\/lib\/[^;]*\/([^/;]+)\.svg/i.exec(style);
  if (img) return img[1].replace(/^\d+-icon-service-/i, "").replace(/^\d+-/, "");
  return undefined;
}

function isGroup(style) {
  return /container=1|\.group;|groupCenter|grIcon=/.test(style);
}

/** Runs one sidebar file and returns the shapes it adds, with the sidebar section each sits in. */
function runSidebar(source, name) {
  const shapes = [];
  let category = "";
  const noop = () => noop;
  const sidebar = {
    setCurrentSearchEntryLibrary(id, sub) {
      category = sub && id && sub.startsWith(id) ? sub.slice(id.length) : (sub ?? "");
    },
    createVertexTemplateEntry(style, width, height, value, title, _a, _b, tags) {
      const name = String(title || value || "").replace(/\s+/g, " ").trim();
      shapes.push({ style, width, height, title: name, tags: tags ?? "", category });
      return noop;
    },
    getTagsForStencil(_gn, stencil, extra) {
      return `${stencil ?? ""} ${extra ?? ""}`.split(/\s+/).filter(Boolean);
    },
    addPaletteFunctions(_id, title) {
      if (!category && title) category = String(title).split("/").pop().trim();
    },
    addPalette: noop,
    createEdgeTemplateEntry: noop,
    createVertexTemplateFromCells: noop,
    createVertexTemplateFromData: noop,
    addDataEntry: noop,
    addEntry: (_tags, fn) => (typeof fn === "function" ? fn() : noop),
  };
  const proto = new Proxy(sidebar, {
    get: (t, k) => (k in t ? t[k] : noop),
    set: (t, k, v) => ((t[k] = v), true),
  });
  const anything = new Proxy(function () {}, { get: () => anything, apply: () => anything, construct: () => anything });
  const constants = new Proxy({}, { get: (_t, k) => String(k).replace(/^STYLE_/, "").toLowerCase().replace(/_([a-z])/g, (_m, c) => c.toUpperCase()) });
  const context = vm.createContext({
    Sidebar: Object.assign(function Sidebar() {}, { prototype: proto }),
    mxConstants: constants,
    mxResources: { get: (k) => k },
    mxUtils: anything,
    mxCell: anything,
    mxGeometry: anything,
    mxPoint: anything,
    mxRectangle: anything,
    Graph: anything,
    Editor: anything,
    EditorUi: anything,
    urlParams: {},
  });
  vm.runInContext(source, context, { filename: `Sidebar-${name}.js` });
  sidebar[`add${name}Palette`].call(proto);
  return shapes;
}

function fit(width, height) {
  const w = Number(width) || ICON_BOX;
  const h = Number(height) || ICON_BOX;
  const scale = ICON_BOX / Math.max(w, h);
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

function rawId(shape, vendor) {
  const key = slug(iconKey(shape.style) ?? String(shape.title ?? "")).replace(new RegExp(`^(${vendor}-)+`), "");
  return `${vendor}-${key}`;
}

/**
 * The entry id for a shape: a numbered variant such as `cloudwatch_2` takes the
 * plain id when no shape has it, unless the number is part of the name (Route 53).
 */
function idFor(shape, vendor, exact) {
  const id = rawId(shape, vendor);
  const number = /-(\d+)$/.exec(id)?.[1];
  if (!number || String(shape.title).trim().endsWith(number)) return id;
  const plain = id.slice(0, -number.length - 1);
  return exact.has(plain) ? id : plain;
}

/** Turns the shapes of one library into catalog entries with unique ids. */
export function toEntries(shapes, vendor) {
  const exact = new Set(shapes.map((s) => rawId(s, vendor)));
  const byId = new Map();
  const seenStyles = new Set();
  for (const s of shapes) {
    const title = String(s.title ?? "").trim();
    if (!title || typeof s.style !== "string" || SKIP_CATEGORY.test(s.category)) continue;
    if (seenStyles.has(s.style)) continue;
    seenStyles.add(s.style);
    const group = isGroup(s.style);
    if (!group && !/resIcon=|prIcon=|image=|shape=mxgraph\./.test(s.style)) continue;
    const category = slug(s.category) || "general";
    // The first shape for an icon wins; later ones are variants (labelled, outlined, another section).
    const id = idFor(s, vendor, exact);
    if (byId.has(id)) continue;
    const tags = [...new Set(`${s.tags} ${title} ${s.category}`.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1))];
    let style = s.style.replace(/;?$/, ";");
    // archsmith lays labels out below icons, as draw.io's cloud icons do; some libraries put them inside.
    if (!group && !LABEL_BELOW.test(style)) style += "verticalLabelPosition=bottom;verticalAlign=top;align=center;";
    const entry = { id, name: title, kind: group ? "group" : "node", vendor, role: category, style };
    if (!group) Object.assign(entry, fit(s.width, s.height));
    entry.tags = tags;
    byId.set(id, entry);
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

async function readSidebar(name, from) {
  if (from) return readFileSync(join(from, `Sidebar-${name}.js`), "utf8");
  const url = `https://raw.githubusercontent.com/jgraph/drawio/${DRAWIO_VERSION}/src/main/webapp/js/diagramly/sidebar/Sidebar-${name}.js`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

async function main() {
  const fromIndex = process.argv.indexOf("--from");
  const from = fromIndex > 0 ? process.argv[fromIndex + 1] : undefined;
  const outDir = join(root, "src/catalog/packs");
  mkdirSync(outDir, { recursive: true });
  const summary = [];
  for (const lib of PACKS) {
    const shapes = [];
    for (const file of lib.files) shapes.push(...runSidebar(await readSidebar(file, from), file));
    const entries = toEntries(shapes, lib.vendor);
    const pack = { vendor: lib.vendor, source: `draw.io ${DRAWIO_VERSION}: ${lib.files.map((f) => `Sidebar-${f}.js`).join(", ")}`, entries };
    const file = join(outDir, `${lib.vendor}.json`);
    const text = JSON.stringify(pack, null, 0).replace(/\},\{"id"/g, '},\n{"id"') + "\n";
    if (!existsSync(file) || readFileSync(file, "utf8") !== text) writeFileSync(file, text);
    summary.push(`${lib.vendor}: ${entries.length} entries (${Math.round(text.length / 1024)} KB)`);
  }
  console.log(summary.join("\n"));
}

if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) await main();
