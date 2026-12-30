// Enforces core-render design decision 2a: the core runs in Node and in browsers,
// so it must not import Node built-ins or Node-only packages, or use Node globals.
// The studio's browser code is held to the same rule (studio design decision 9).
import { builtinModules } from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const CORE_DIRS = ["src/spec", "src/catalog", "src/model", "src/layout", "src/drawio"];
const CORE_FILES = ["src/index.ts", "src/diagnostics.ts"];

/** Bare packages the core may import; everything else must be relative. */
const ALLOWED_PACKAGES = ["yaml", "zod", "elkjs/lib/elk.bundled.js"];
/** The studio's browser code may also import CodeMirror. */
const STUDIO_PACKAGE_PREFIXES = ["@codemirror/", "react", "react-dom", "lucide-react"];

const NODE_BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const NODE_GLOBALS = /\b(process|Buffer|__dirname|__filename|require)\s*[.(]/;

function listTs(dir: string): string[] {
  let stat;
  try {
    stat = statSync(dir);
  } catch {
    return [];
  }
  if (stat.isFile()) return /\.tsx?$/.test(dir) ? [dir] : [];
  return readdirSync(dir).flatMap((name) => listTs(join(dir, name)));
}

export function coreFiles(): string[] {
  return [...CORE_DIRS, ...CORE_FILES].flatMap((p) => listTs(join(ROOT, p))).sort();
}

export function studioFiles(): string[] {
  return listTs(join(ROOT, "studio")).sort();
}

export function findViolations(source: string, allowedPrefixes: readonly string[] = []): string[] {
  const problems: string[] = [];
  // Type-only imports vanish at build time, so they can't pull Node into a browser bundle.
  const specifiers = [
    ...source.matchAll(/\b(?:import|export)\s(?!type\s)[^;]*?\sfrom\s*["']([^"']+)["']/g),
    ...source.matchAll(/\bimport\s*["']([^"']+)["']/g),
    ...source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g),
  ].map((m) => m[1]!);
  for (const spec of specifiers) {
    if (spec.startsWith(".")) continue;
    if (NODE_BUILTINS.has(spec) || spec.startsWith("node:")) {
      problems.push(`imports Node built-in "${spec}"`);
    } else if (!ALLOWED_PACKAGES.includes(spec) && !allowedPrefixes.some((p) => spec === p || spec.startsWith(p.endsWith("/") ? p : `${p}/`))) {
      problems.push(`imports "${spec}", which is not on the core allowlist`);
    }
  }
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const global = withoutComments.match(NODE_GLOBALS);
  if (global) problems.push(`uses Node global "${global[1]}"`);
  return problems;
}

describe("core boundary", () => {
  test("detector catches forbidden imports and globals", () => {
    expect(findViolations(`import { readFileSync } from "node:fs";`)).toHaveLength(1);
    expect(findViolations(`import * as path from "path";`)).toHaveLength(1);
    expect(findViolations(`import "fs";`)).toHaveLength(1);
    expect(findViolations(`const m = await import("node:os");`)).toHaveLength(1);
    expect(findViolations(`import { Command } from "commander";`)).toHaveLength(1);
    expect(findViolations(`const x = process.env.HOME;`)).toHaveLength(1);
    expect(findViolations(`import { z } from "zod";\nimport { a } from "./a.js";`)).toEqual([]);
    expect(findViolations(`import type { ELK } from "elkjs/lib/elk-api.js";`)).toEqual([]);
    expect(findViolations(`import type { Stats } from "node:fs";`)).toEqual([]);
  });

  test("core sources import no Node APIs", () => {
    const files = coreFiles();
    expect(files.length).toBeGreaterThan(0);
    const violations = files.flatMap((file) =>
      findViolations(readFileSync(file, "utf8")).map((p) => `${relative(ROOT, file)}: ${p}`),
    );
    expect(violations).toEqual([]);
  });

  test("studio browser sources import no Node APIs", () => {
    const files = studioFiles();
    expect(files.length).toBeGreaterThan(0);
    const violations = files.flatMap((file) =>
      findViolations(readFileSync(file, "utf8"), STUDIO_PACKAGE_PREFIXES).map((p) => `${relative(ROOT, file)}: ${p}`),
    );
    expect(violations).toEqual([]);
  });

  test("the Anthropic SDKs are used only under src/cli", () => {
    const files = [...listTs(join(ROOT, "src")), ...studioFiles()].filter((f) => !relative(ROOT, f).startsWith("src/cli/"));
    const offenders = files.filter((f) => /["']@anthropic-ai\/(sdk|claude-agent-sdk)/.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  test("studio allowlist admits CodeMirror and React only", () => {
    expect(findViolations(`import { EditorView } from "@codemirror/view";`, STUDIO_PACKAGE_PREFIXES)).toEqual([]);
    expect(findViolations(`import { EditorView } from "@codemirror/view";`)).toHaveLength(1);
    expect(findViolations(`import { useState } from "react";`, STUDIO_PACKAGE_PREFIXES)).toEqual([]);
    expect(findViolations(`import { createRoot } from "react-dom/client";`, STUDIO_PACKAGE_PREFIXES)).toEqual([]);
    expect(findViolations(`import express from "express";`, STUDIO_PACKAGE_PREFIXES)).toHaveLength(1);
    expect(findViolations(`import x from "react-evil";`, STUDIO_PACKAGE_PREFIXES)).toHaveLength(1);
  });
});
