import type { z } from "zod";
import type { Diagnostic } from "../diagnostics.js";
import type { PathSegment, YamlSource } from "./yaml.js";

/** Converts zod issues into located diagnostics with readable messages. */
export function issuesToDiagnostics(
  issues: readonly z.core.$ZodIssue[],
  src: YamlSource,
  basePath: readonly PathSegment[] = [],
  prefix = "",
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const issue of issues) {
    const path = [...basePath, ...(issue.path as PathSegment[])];
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        out.push(src.diagnostic([...path, key], `${prefix}unknown field "${key}"`));
      }
      continue;
    }
    out.push(src.diagnostic(path, prefix + describeIssue(issue)));
  }
  return out;
}

function describeIssue(issue: z.core.$ZodIssue): string {
  const field = issue.path.length > 0 ? String(issue.path[issue.path.length - 1]) : "value";
  switch (issue.code) {
    case "invalid_type":
      if (issue.input === undefined) return `missing required field "${field}"`;
      return `"${field}" must be ${article(issue.expected)}, got ${typeName(issue.input)}`;
    case "invalid_value":
      return `"${field}" must be one of: ${issue.values.map(String).join(", ")}`;
    default:
      return issue.message;
  }
}

function article(expected: string): string {
  if (expected === "int") return "an integer";
  return /^[aeiou]/.test(expected) ? `an ${expected}` : `a ${expected}`;
}

function typeName(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "a list";
  if (typeof v === "object") return "a map";
  return `${typeof v} ${JSON.stringify(v)}`;
}
