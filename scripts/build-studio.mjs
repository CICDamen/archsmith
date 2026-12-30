#!/usr/bin/env node
// Bundles the studio page (studio/main.ts plus the core and CodeMirror) into
// dist/studio/, next to the built CLI that serves it (see the studio design.md 3).
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist/studio");
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(root, "studio/main.ts")],
  outfile: join(out, "studio.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  logLevel: "warning",
});

for (const file of ["index.html", "studio.css"]) {
  copyFileSync(join(root, "studio", file), join(out, file));
}
