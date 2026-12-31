#!/usr/bin/env bun
// Renders the studio's app icons from studio/icons/logo.svg and favicon.svg into
// committed PNGs, so neither the build nor the image needs the renderer
// (see the hosted-studio design.md 8). Run it after changing either SVG.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const icons = join(dirname(fileURLToPath(import.meta.url)), "../studio/icons");
const logo = readFileSync(join(icons, "logo.svg"), "utf8");
const favicon = readFileSync(join(icons, "favicon.svg"), "utf8");

/** The logo on a square tile without rounded corners, for platforms that apply their own mask. */
const fullBleed = logo.replace(' rx="22"', "");

/** The full-bleed logo with its mark shrunk to the maskable safe zone (the middle 80%). */
const maskable = fullBleed.replace(/(<rect width="100" height="100"[^>]*\/>)([\s\S]*)<\/svg>/, '$1<g transform="translate(10 10) scale(0.8)">$2</g></svg>');

const outputs = [
  ["icon-192.png", logo, 192],
  ["icon-512.png", logo, 512],
  ["icon-maskable-512.png", maskable, 512],
  ["apple-touch-icon.png", fullBleed, 180],
  ["favicon-32.png", favicon, 32],
];

for (const [file, svg, size] of outputs) {
  const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
  writeFileSync(join(icons, file), png);
}
