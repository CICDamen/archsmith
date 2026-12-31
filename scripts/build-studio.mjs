#!/usr/bin/env bun
// Bundles the studio page (studio/main.tsx plus the core, React and CodeMirror)
// into dist/studio/ next to the built CLI, and builds its stylesheet with the
// Tailwind CLI (see the web-app design.md 9).
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist/studio");
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(root, "studio/main.tsx")],
  outfile: join(out, "studio.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  minify: true,
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});

const tailwind = spawnSync(
  join(root, "node_modules/.bin/tailwindcss"),
  ["-i", join(root, "studio/app.css"), "-o", join(out, "studio.css"), "--minify"],
  { cwd: root, stdio: ["ignore", "ignore", "inherit"] },
);
if (tailwind.status !== 0) process.exit(tailwind.status ?? 1);

copyFileSync(join(root, "studio/index.html"), join(out, "index.html"));
copyFileSync(join(root, "studio/login.html"), join(out, "login.html"));
copyFileSync(join(root, "studio/manifest.webmanifest"), join(out, "manifest.webmanifest"));
cpSync(join(root, "studio/icons"), join(out, "icons"), { recursive: true });
