import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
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

function studio(args: string[], env: NodeJS.ProcessEnv = {}): Run {
  child = spawn(process.execPath, [CLI, "studio", ...args], { cwd: dir, env: { ...noCredentials(), ...env } });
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
    for (const option of ["--catalog <file>", "--port <number>", "--no-open", "4321", "--feedback-dir <dir>", "--host <address>", "--allowed-host <name>", "ARCHSMITH_ALLOWED_HOSTS"]) expect(run.stdout).toContain(option);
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

  describe("workspace and hosting", () => {
    /** Sends a GET with a chosen Host header, which fetch doesn't allow. */
    function get(port: number, path: string, host: string) {
      return new Promise<number>((resolve, reject) => {
        const req = request({ host: "127.0.0.1", port, path, headers: { host }, setHost: false }, (res) => {
          res.resume();
          resolve(res.statusCode!);
        });
        req.on("error", reject);
        req.end();
      });
    }

    async function waitFor(run: Run, pattern: RegExp): Promise<RegExpExecArray> {
      for (let i = 0; i < 100; i++) {
        const match = pattern.exec(run.stdout);
        if (match) return match;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`no ${pattern} printed; stderr: ${run.stderr}`);
    }

    test("a directory starts a workspace and prints its URL", async () => {
      mkdirSync(join(dir, "diagrams"));
      writeFileSync(join(dir, "diagrams", "checkout.arch.yaml"), SPEC);
      const run = studio(["diagrams", "--no-open", "--port", "0"]);
      const url = await waitForUrl(run);
      const list = (await (await fetch(`${url}api/diagrams`)).json()) as { mode: string; diagrams: { name: string }[] };
      expect(list).toMatchObject({ mode: "workspace", diagrams: [{ name: "checkout.arch.yaml" }] });
      child!.kill("SIGINT");
      expect(await run.exit).toBe(0);
    });

    test("--host 0.0.0.0 prints where it listens, serves allowed hosts and answers /healthz for any host", async () => {
      const run = studio([".", "--host", "0.0.0.0", "--allowed-host", "archsmith.example.com", "--port", "0"], { ARCHSMITH_ALLOWED_HOSTS: "studio.example.org, other.example.org" });
      const port = Number((await waitFor(run, /listening on 0\.0\.0\.0:(\d+)/))[1]);
      expect(run.stdout).not.toMatch(/http:\/\//);
      expect(await get(port, "/api/diagrams", "archsmith.example.com")).toBe(200);
      expect(await get(port, "/api/diagrams", "Studio.Example.org:443")).toBe(200);
      expect(await get(port, "/api/diagrams", "attacker.example")).toBe(403);
      expect(await get(port, "/healthz", "10.42.0.17:4321")).toBe(200);
      expect(run.stderr).not.toContain("could not open a browser");
      child!.kill("SIGTERM");
      expect(await run.exit).toBe(0);
    });

    test("ARCHSMITH_USERNAME and ARCHSMITH_PASSWORD turn on sign-in", async () => {
      const run = studio([".", "--host", "0.0.0.0", "--port", "0"], { ARCHSMITH_USERNAME: "casper", ARCHSMITH_PASSWORD: "secret pass" });
      const port = Number((await waitFor(run, /listening on 0\.0\.0\.0:(\d+)/))[1]);
      await waitFor(run, /Sign-in: required, as casper/);
      expect(run.stdout).not.toContain("secret pass");
      expect(await get(port, "/api/diagrams", "localhost")).toBe(401);
      child!.kill("SIGTERM");
      expect(await run.exit).toBe(0);
    });

    test.each([{ ARCHSMITH_USERNAME: "casper" }, { ARCHSMITH_PASSWORD: "secret pass" }])("sign-in needs both a username and a password (%j)", async (env) => {
      const run = studio([".", "--no-open", "--port", "0"], env);
      expect(await run.exit).toBe(1);
      expect(run.stderr).toContain("set both ARCHSMITH_USERNAME and ARCHSMITH_PASSWORD");
    });

    test("an allowed host that isn't a host name is refused", async () => {
      const run = studio([".", "--no-open", "--port", "0", "--allowed-host", "https://archsmith.example.com/"]);
      expect(await run.exit).toBe(1);
      expect(run.stderr).toContain("https://archsmith.example.com/");
      expect(run.stderr).toContain("archsmith.example.com");
      expect(run.stderr).toContain("host name");
    });
  });
});
