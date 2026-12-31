import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { diagramFileName, Workspace } from "../src/cli/workspace.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "archsmith-workspace-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const write = (name: string, text: string, age = 0) => {
  writeFileSync(join(dir, name), text);
  const t = new Date(Date.now() - age * 1000);
  utimesSync(join(dir, name), t, t);
};

describe("diagram file names", () => {
  test("turns a name into a lowercase kebab file name", () => {
    expect(diagramFileName("Checkout flow")).toBe("checkout-flow.arch.yaml");
    expect(diagramFileName("  Data / Platform v2!  ")).toBe("data-platform-v2.arch.yaml");
    expect(diagramFileName("billing.arch.yaml")).toBe("billing.arch.yaml");
  });

  test("refuses a name with no letters or digits", () => {
    expect(diagramFileName(" -- !! ")).toBeUndefined();
    expect(diagramFileName("")).toBeUndefined();
  });
});

describe("workspace", () => {
  test("lists only .arch.yaml files directly in the directory, newest first, with titles", () => {
    write("checkout.arch.yaml", "title: Checkout\nnodes: {}\n", 10);
    write("data.arch.yaml", "title: Data platform\n", 5);
    write("broken.arch.yaml", "title: [oops\n", 20);
    write("notes.md", "# notes");
    write(".hidden.arch.yaml", "title: Hidden\n");
    mkdirSync(join(dir, "old"));
    writeFileSync(join(dir, "old", "a.arch.yaml"), "title: A\n");
    mkdirSync(join(dir, "folder.arch.yaml"));
    const list = Workspace.directory(dir).list();
    expect(list.map((d) => [d.name, d.title])).toEqual([
      ["data.arch.yaml", "Data platform"],
      ["checkout.arch.yaml", "Checkout"],
      ["broken.arch.yaml", null],
    ]);
  });

  test("resolves only current diagram names, never paths", () => {
    write("checkout.arch.yaml", "title: C\n");
    writeFileSync(join(dir, "..", "secrets.arch.yaml"), "x");
    const ws = Workspace.directory(dir);
    expect(ws.pathOf("checkout.arch.yaml")).toBe(join(dir, "checkout.arch.yaml"));
    for (const name of ["../secrets.arch.yaml", "old/a.arch.yaml", ".hidden.arch.yaml", "notes.md", "missing.arch.yaml", "..%2Fsecrets.arch.yaml"]) {
      expect(ws.pathOf(name)).toBeUndefined();
    }
    rmSync(join(dir, "..", "secrets.arch.yaml"));
  });

  test("creates a diagram from a name and refuses taken or empty names", () => {
    const ws = Workspace.directory(dir);
    const made = ws.create("Checkout flow", "title: New\n");
    expect(made).toMatchObject({ ok: true, entry: { name: "checkout-flow.arch.yaml", title: "New" } });
    expect(readFileSync(join(dir, "checkout-flow.arch.yaml"), "utf8")).toBe("title: New\n");
    expect(ws.create("checkout FLOW", "other")).toEqual({ ok: false, error: "exists" });
    expect(readFileSync(join(dir, "checkout-flow.arch.yaml"), "utf8")).toBe("title: New\n");
    expect(ws.create("!!!", "x")).toEqual({ ok: false, error: "invalid" });
  });

  test("deletes a diagram's file", () => {
    write("old.arch.yaml", "title: Old\n");
    const ws = Workspace.directory(dir);
    expect(ws.delete("old.arch.yaml")).toBe(true);
    expect(existsSync(join(dir, "old.arch.yaml"))).toBe(false);
    expect(ws.delete("old.arch.yaml")).toBe(false);
  });

  test("a single-file workspace holds its spec, existing or not, and can't create or delete", () => {
    const ws = Workspace.file(join(dir, "new.arch.yaml"));
    expect(ws.list()).toEqual([{ name: "new.arch.yaml", title: null, mtime: 0 }]);
    expect(ws.pathOf("new.arch.yaml")).toBe(join(dir, "new.arch.yaml"));
    expect(ws.pathOf("other.arch.yaml")).toBeUndefined();
    expect(ws.create("x", "y")).toEqual({ ok: false, error: "unsupported" });
    expect(() => ws.delete("new.arch.yaml")).toThrow();
    write("other.arch.yaml", "title: Other\n");
    expect(ws.list()).toHaveLength(1);
  });
});
