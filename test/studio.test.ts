import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Diagnostic, Result } from "../src/diagnostics.js";
import { renderSpec } from "../src/index.js";
import { MISSING_VERSION, StudioController, type ControllerDeps, type DiskSpec, type SaveResult } from "../studio/controller.js";
import { DRAWIO_ORIGIN, DrawioEmbed } from "../studio/drawio-embed.js";
import { EXAMPLE_SPEC } from "../src/spec/example.js";

const ROOT = join(import.meta.dirname, "..");
const run = promisify(execFile);

const ok = (value: string): Result<string> => ({ ok: true, value });
const bad = (message: string): Result<string> => ({ ok: false, diagnostics: [{ path: "nodes.x", message, line: 2, column: 3 }] });

/** A controller with a stub render (`xml:<text>`, or an error when the text contains "BAD") and stub disk. */
function setup(initial: DiskSpec = { text: "a", version: "v1" }, overrides: Partial<ControllerDeps> = {}) {
  const disk = { ...initial };
  const renders: string[] = [];
  const saves: { text: string; base: string }[] = [];
  const deps: ControllerDeps = {
    render: async (text) => {
      renders.push(text);
      return text.includes("BAD") ? bad("unknown service") : ok(`xml:${text}`);
    },
    save: async (text, base): Promise<SaveResult> => {
      saves.push({ text, base });
      if (base !== disk.version) return { ok: false, version: disk.version };
      disk.text = text;
      disk.version = `v:${text}`;
      return { ok: true, version: disk.version };
    },
    fetchSpec: async () => ({ ...disk }),
    onChange: () => {},
    ...overrides,
  };
  const controller = new StudioController(initial, "example", deps);
  return { controller, disk, renders, saves };
}

describe("studio controller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("renders once after continuous typing, not per keystroke", async () => {
    const { controller, renders } = setup();
    for (const text of ["ab", "abc", "abcd", "abcde"]) {
      controller.edit(text);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(renders).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(renders).toEqual(["abcde"]);
    expect(controller.state.xml).toBe("xml:abcde");
  });

  test("redraws within a second of the last edit", async () => {
    const { controller } = setup();
    controller.edit("b");
    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.state.xml).toBe("xml:b");
  });

  test("drops a stale render that finishes after a newer one", async () => {
    const resolvers: ((r: Result<string>) => void)[] = [];
    const { controller } = setup(undefined, { render: () => new Promise((r) => resolvers.push(r)) });
    const first = controller.renderNow();
    const second = controller.renderNow();
    resolvers[1]!(ok("new"));
    await second;
    resolvers[0]!(ok("old"));
    await first;
    expect(controller.state.xml).toBe("new");
  });

  test("keeps the last good diagram while the spec has errors, then clears diagnostics", async () => {
    const { controller } = setup();
    await controller.renderNow();
    expect(controller.state.xml).toBe("xml:a");
    controller.edit("a BAD");
    await vi.advanceTimersByTimeAsync(300);
    expect(controller.state.diagnostics).toHaveLength(1);
    expect(controller.state.xml).toBe("xml:a");
    expect(controller.state.renderedText).toBe("a");
    controller.edit("a fixed");
    await vi.advanceTimersByTimeAsync(300);
    expect(controller.state.diagnostics).toEqual([]);
    expect(controller.state.xml).toBe("xml:a fixed");
    expect(controller.state.renderedText).toBe("a fixed");
  });

  test("save writes the editor text and clears dirty, also with errors", async () => {
    const { controller, disk } = setup();
    controller.edit("a BAD");
    expect(controller.state.dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    await controller.save();
    expect(disk.text).toBe("a BAD");
    expect(controller.state.dirty).toBe(false);
    expect(controller.state.diagnostics).toHaveLength(1);
  });

  test("applies a disk change when the editor is clean", async () => {
    const { controller, disk, renders } = setup();
    disk.text = "from disk";
    disk.version = "v2";
    await controller.diskChanged("v2");
    expect(controller.state.text).toBe("from disk");
    expect(controller.state.dirty).toBe(false);
    expect(controller.state.conflict).toBeNull();
    expect(renders).toContain("from disk");
  });

  test("ignores a change event for the version it already has", async () => {
    const { controller, renders } = setup();
    await controller.diskChanged("v1");
    expect(renders).toEqual([]);
  });

  test("raises a conflict for a disk change under unsaved edits, and reload replaces the text", async () => {
    const { controller, disk } = setup();
    controller.edit("mine");
    disk.text = "theirs";
    disk.version = "v2";
    await controller.diskChanged("v2");
    expect(controller.state.text).toBe("mine");
    expect(controller.state.conflict).toEqual({ version: "v2" });
    await controller.reloadFromDisk();
    expect(controller.state.text).toBe("theirs");
    expect(controller.state.conflict).toBeNull();
    expect(controller.state.dirty).toBe(false);
  });

  test("a save that hits a newer file raises a conflict and writes nothing", async () => {
    const { controller, disk } = setup();
    controller.edit("mine");
    disk.text = "theirs";
    disk.version = "v2";
    await controller.save();
    expect(disk.text).toBe("theirs");
    expect(controller.state.conflict).toEqual({ version: "v2" });
    expect(controller.state.dirty).toBe(true);
  });

  test("keep my edits lets the next save overwrite", async () => {
    const { controller, disk } = setup();
    controller.edit("mine");
    disk.text = "theirs";
    disk.version = "v2";
    await controller.save();
    controller.keepMine();
    expect(controller.state.conflict).toBeNull();
    await controller.save();
    expect(disk.text).toBe("mine");
    expect(controller.state.dirty).toBe(false);
  });

  test("a disk change during a chat turn waits, then becomes a conflict under the turn's edits", async () => {
    const { controller, disk, saves } = setup();
    controller.beginTurn();
    expect(controller.state.turnRunning).toBe(true);
    controller.edit("a+chat");
    disk.text = "theirs";
    disk.version = "v2";
    await controller.diskChanged("v2");
    expect(controller.state.conflict).toBeNull();
    expect(controller.state.text).toBe("a+chat");
    await controller.endTurn();
    expect(controller.state.conflict).toEqual({ version: "v2" });
    expect(controller.state.text).toBe("a+chat");
    expect(saves).toEqual([]);
  });

  test("chat edits mark the spec dirty and redraw, without saving", async () => {
    const { controller, renders, saves } = setup();
    controller.beginTurn();
    controller.edit("a1");
    controller.edit("a2");
    await vi.advanceTimersByTimeAsync(400);
    await controller.endTurn();
    expect(controller.state.dirty).toBe(true);
    expect(renders).toEqual(["a2"]);
    expect(controller.state.xml).toBe("xml:a2");
    expect(saves).toEqual([]);
  });

  test("a disk change during a turn with no edits reloads once the turn ends", async () => {
    const { controller, disk } = setup();
    controller.beginTurn();
    disk.text = "theirs";
    disk.version = "v2";
    await controller.diskChanged("v2");
    await controller.reloadFromDisk();
    expect(controller.state.text).toBe("a");
    await controller.endTurn();
    expect(controller.state.text).toBe("theirs");
  });

  test("a missing file starts with the example and is created on first save", async () => {
    const { controller, disk, saves } = setup({ text: null, version: MISSING_VERSION });
    expect(controller.state.text).toBe("example");
    expect(controller.state.dirty).toBe(true);
    await controller.save();
    expect(saves).toEqual([{ text: "example", base: MISSING_VERSION }]);
    expect(disk.text).toBe("example");
    expect(controller.state.dirty).toBe(false);
  });

  test("a failed save reports an error and keeps the edits", async () => {
    const { controller } = setup(undefined, { save: () => Promise.reject(new Error("offline")) });
    controller.edit("mine");
    await controller.save();
    expect(controller.state.error).toContain("offline");
    expect(controller.state.dirty).toBe(true);
    expect(controller.state.saving).toBe(false);
  });
});

describe("draw.io embed", () => {
  function fakeFrame() {
    const posted: { message: unknown; origin: string }[] = [];
    const frame = { postMessage: (m: string, origin: string) => posted.push({ message: JSON.parse(m), origin }) };
    return { frame, posted };
  }
  const init = { origin: DRAWIO_ORIGIN, data: JSON.stringify({ event: "init" }) };

  test("queues the latest document until init, then loads it", () => {
    const { frame, posted } = fakeFrame();
    const embed = new DrawioEmbed(() => frame);
    embed.show("<one/>");
    embed.show("<two/>");
    expect(posted).toEqual([]);
    embed.handleMessage(init);
    expect(posted).toEqual([{ message: { action: "load", xml: "<two/>", autosave: 0 }, origin: DRAWIO_ORIGIN }]);
  });

  test("loads every later document right away", () => {
    const { frame, posted } = fakeFrame();
    const embed = new DrawioEmbed(() => frame);
    embed.handleMessage(init);
    expect(posted).toEqual([]);
    embed.show("<a/>");
    embed.show("<b/>");
    expect(posted.map((p) => (p.message as { xml: string }).xml)).toEqual(["<a/>", "<b/>"]);
  });

  test("ignores messages from other origins, non-init events and junk", () => {
    const { frame, posted } = fakeFrame();
    const embed = new DrawioEmbed(() => frame);
    embed.show("<a/>");
    embed.handleMessage({ origin: "https://evil.example", data: JSON.stringify({ event: "init" }) });
    embed.handleMessage({ origin: DRAWIO_ORIGIN, data: JSON.stringify({ event: "save", xml: "<edited/>" }) });
    embed.handleMessage({ origin: DRAWIO_ORIGIN, data: "not json" });
    embed.handleMessage({ origin: DRAWIO_ORIGIN, data: { event: "init" } });
    expect(embed.isReady).toBe(false);
    expect(posted).toEqual([]);
  });
});

describe("starter spec", () => {
  test("renders without diagnostics", async () => {
    const res = await renderSpec(EXAMPLE_SPEC, { sourceName: "new.arch.yaml" });
    const diagnostics: Diagnostic[] = res.ok ? [] : res.diagnostics;
    expect(diagnostics).toEqual([]);
  });
});

describe("preview matches the CLI", () => {
  const examples = readdirSync(join(ROOT, "examples")).filter((f) => f.endsWith(".arch.yaml"));

  test.each(examples)("%s", async (file) => {
    const specPath = `examples/${file}`;
    const catalogPath = "test/fixtures/studio-catalog.yaml";
    const catalogs = [{ name: catalogPath, text: readFileSync(join(ROOT, catalogPath), "utf8") }];
    // The way the studio page calls the core: spec text, catalog texts in startup order, spec path as sourceName.
    const preview = await renderSpec(readFileSync(join(ROOT, specPath), "utf8"), { catalogs, sourceName: specPath });
    const { stdout } = await run(process.execPath, ["dist/cli/main.js", "render", specPath, "--catalog", catalogPath, "--output", "-"], {
      cwd: ROOT,
      maxBuffer: 16 * 1024 * 1024,
    });
    expect(preview.ok && preview.value).toBe(stdout);
  });
});
