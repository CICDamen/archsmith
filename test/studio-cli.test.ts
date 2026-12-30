import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const CLI = join(import.meta.dirname, "../dist/cli/main.js");
const SPEC = "title: T\nnodes:\n  docs: { service: aws-s3 }\n";

let dir: string;
let child: ChildProcess | undefined;
let blocker: Server | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "archsmith-studio-cli-"));
});
afterEach(() => {
  child?.kill("SIGKILL");
  child = undefined;
  blocker?.close();
  blocker = undefined;
  rmSync(dir, { recursive: true, force: true });
});

interface Run {
  stdout: string;
  stderr: string;
  exit: Promise<number | null>;
}

/** The environment with every Claude credential removed, and an empty config dir. */
function noCredentials(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("ANTHROPIC_")));
  return { ...env, ANTHROPIC_CONFIG_DIR: join(dir, "anthropic-config") };
}

function studio(args: string[]): Run {
  child = spawn(process.execPath, [CLI, "studio", ...args], { cwd: dir, env: noCredentials() });
  const run: Run = { stdout: "", stderr: "", exit: Promise.resolve(null) };
  child.stdout!.on("data", (c) => (run.stdout += c));
  child.stderr!.on("data", (c) => (run.stderr += c));
  run.exit = new Promise((resolve) => child!.on("exit", (code) => resolve(code)));
  return run;
}

async function waitForUrl(run: Run): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(run.stdout)?.[0];
    if (url) return url;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`no URL printed; stderr: ${run.stderr}`);
}

describe("archsmith studio", () => {
  test("starts without credentials, and a chat turn explains how to set them up", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    const run = studio(["spec.arch.yaml", "--no-open", "--port", "0"]);
    const url = await waitForUrl(run);
    expect(await (await fetch(`${url}api/diagrams/spec.arch.yaml/chat`)).json()).toMatchObject({ messages: [], running: false, currentModel: "claude-opus-5-6" });
    const res = await fetch(`${url}api/diagrams/spec.arch.yaml/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "add a queue", specText: SPEC }),
    });
    const body = await res.text();
    expect(body).toMatch(/^event: error$/m);
    expect(body).toContain('"kind":"auth"');
    expect(body).toContain("ant auth login");
    expect(body).toContain("ANTHROPIC_API_KEY");
    expect(body).not.toMatch(/^event: spec$/m);
    child!.kill("SIGINT");
    expect(await run.exit).toBe(0);
  });

  test("prints its URL, serves the spec, and exits 0 on SIGINT", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    const run = studio(["spec.arch.yaml", "--no-open", "--port", "0"]);
    const url = await waitForUrl(run);
    const state = (await (await fetch(`${url}api/diagrams/spec.arch.yaml/state`)).json()) as { spec: { text: string; path: string } };
    expect(state.spec.text).toBe(SPEC);
    expect(state.spec.path).toBe("spec.arch.yaml");
    expect((await fetch(url)).status).toBe(200);
    child!.kill("SIGINT");
    expect(await run.exit).toBe(0);
  });

  test("exits 0 on SIGTERM too", async () => {
    const run = studio(["new.arch.yaml", "--no-open", "--port", "0"]);
    await waitForUrl(run);
    child!.kill("SIGTERM");
    expect(await run.exit).toBe(0);
  });

  test("port in use", async () => {
    blocker = createServer();
    await new Promise<void>((r) => blocker!.listen(0, "127.0.0.1", r));
    const port = (blocker.address() as { port: number }).port;
    const run = studio(["spec.arch.yaml", "--no-open", "--port", String(port)]);
    expect(await run.exit).toBe(1);
    expect(run.stderr).toContain(`port ${port} is already in use`);
    expect(run.stderr).toContain("--port");
  });

  test("missing catalog file", async () => {
    const run = studio(["spec.arch.yaml", "--no-open", "--port", "0", "--catalog", "missing.yaml"]);
    expect(await run.exit).toBe(1);
    expect(run.stderr).toContain("missing.yaml");
  });

  test("missing spec directory", async () => {
    const run = studio(["nowhere/spec.arch.yaml", "--no-open", "--port", "0"]);
    expect(await run.exit).toBe(1);
    expect(run.stderr).toContain("does not exist");
  });

  test("invalid port", async () => {
    const run = studio(["spec.arch.yaml", "--no-open", "--port", "http"]);
    expect(await run.exit).toBe(1);
    expect(run.stderr).toContain('invalid port "http"');
  });

  test("--help lists the options", async () => {
    const run = studio(["--help"]);
    expect(await run.exit).toBe(0);
    for (const option of ["--catalog <file>", "--port <number>", "--no-open", "4321", "--feedback-dir <dir>"]) expect(run.stdout).toContain(option);
  });

  test("a feedback path that is a file is refused", async () => {
    writeFileSync(join(dir, "notes.txt"), "x");
    const run = studio(["spec.arch.yaml", "--no-open", "--port", "0", "--feedback-dir", "notes.txt"]);
    expect(await run.exit).toBe(1);
    expect(run.stderr).toContain("notes.txt");
    expect(run.stderr).toContain("--feedback-dir");
  });

  test.each([
    [[] as string[], ".archsmith"],
    [["--feedback-dir", "../shared-feedback"], "../shared-feedback"],
  ])("ratings go to the feedback directory (%j)", async (extra, where) => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    const run = studio(["spec.arch.yaml", "--no-open", "--port", "0", ...extra]);
    const url = await waitForUrl(run);
    expect(existsSync(join(dir, where))).toBe(false);
    const res = await fetch(`${url}api/feedback`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subject: "diagram", specText: SPEC, rating: "good" }),
    });
    expect(res.status).toBe(200);
    expect(existsSync(join(dir, where, "feedback.jsonl"))).toBe(true);
    rmSync(join(dir, where), { recursive: true, force: true });
  });
});
