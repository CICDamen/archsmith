import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { EXAMPLE_SPEC } from "../src/spec/example.js";
import { startStudioServer, versionOf, type StudioServer } from "../src/cli/studio-server.js";
import { FakeModel, type Step } from "./fake-model.js";

const ASSETS = join(import.meta.dirname, "../dist/studio");
const SPEC = "title: Checkout\nnodes:\n  api: { service: aws-lambda }\n  db: { service: aws-rds }\nflows:\n  - { from: api, to: db }\n";

let dir: string;
let server: StudioServer | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "archsmith-ws-"));
  writeFileSync(join(dir, "checkout.arch.yaml"), SPEC);
  writeFileSync(join(dir, "data.arch.yaml"), "title: Data\nnodes:\n  s3: { service: aws-s3 }\n");
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function start(opts: { turns?: Step[][]; specPath?: string } = {}) {
  const model = new FakeModel(opts.turns ?? []);
  server = await startStudioServer({
    ...(opts.specPath ? { specPath: opts.specPath } : { workspaceDir: dir }),
    catalogPaths: [],
    port: 0,
    assetsDir: ASSETS,
    settleMs: 40,
    chatModel: model,
  });
  return model;
}

function raw(path: string, opts: { method?: string; body?: unknown } = {}, onData?: (chunk: string) => void) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const headers: Record<string, string> = { host: `127.0.0.1:${server!.port}` };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    const req = request({ host: "127.0.0.1", port: server!.port, path, method: opts.method ?? "GET", headers, setHost: false }, (res) => {
      let body = "";
      res.on("data", (c: Buffer) => {
        body += c;
        onData?.(String(c));
      });
      res.on("end", () => resolve({ status: res.statusCode!, body }));
    });
    req.on("error", reject);
    req.end(opts.body === undefined ? undefined : JSON.stringify(opts.body));
  });
}

const diagrams = async () => JSON.parse((await raw("/api/diagrams")).body) as { mode: string; diagrams: { name: string; title: string | null }[] };
const send = (name: string, message: string, onData?: (c: string) => void) =>
  raw(`/api/diagrams/${name}/chat`, { method: "POST", body: { message, specText: readFileSync(join(dir, name), "utf8") } }, onData);

/** Collects server-sent events until closed. */
function subscribe(): Promise<{ events: { event: string; data: unknown }[]; close: () => void }> {
  return new Promise((resolve, reject) => {
    const events: { event: string; data: unknown }[] = [];
    const req = request({ host: "127.0.0.1", port: server!.port, path: "/api/events" }, (res: IncomingMessage) => {
      let buffer = "";
      res.on("data", (chunk) => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (event && data) events.push({ event, data: JSON.parse(data) });
        }
      });
      resolve({ events, close: () => req.destroy() });
    });
    req.on("error", reject);
    req.end();
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(done: () => boolean) {
  for (let i = 0; i < 60 && !done(); i++) await wait(50);
}

describe("workspace routes", () => {
  test("lists the diagrams with titles", async () => {
    await start();
    const list = await diagrams();
    expect(list.mode).toBe("workspace");
    expect(list.diagrams.map((d) => [d.name, d.title]).sort()).toEqual([
      ["checkout.arch.yaml", "Checkout"],
      ["data.arch.yaml", "Data"],
    ]);
  });

  test("serves and saves a diagram by name", async () => {
    await start();
    const state = JSON.parse((await raw("/api/diagrams/data.arch.yaml/state")).body);
    expect(state.spec).toMatchObject({ path: "data.arch.yaml", text: expect.stringContaining("title: Data") });
    const saved = await raw("/api/diagrams/data.arch.yaml/spec", { method: "PUT", body: { text: "title: Data 2\n", baseVersion: state.spec.version } });
    expect(saved.status).toBe(200);
    expect(readFileSync(join(dir, "data.arch.yaml"), "utf8")).toBe("title: Data 2\n");
  });

  test("creates a diagram from a name with the example spec, and refuses a taken one", async () => {
    await start();
    const made = await raw("/api/diagrams", { method: "POST", body: { name: "Checkout flow" } });
    expect(made.status).toBe(201);
    expect(JSON.parse(made.body)).toMatchObject({ name: "checkout-flow.arch.yaml" });
    expect(readFileSync(join(dir, "checkout-flow.arch.yaml"), "utf8")).toBe(EXAMPLE_SPEC);
    expect((await raw("/api/diagrams", { method: "POST", body: { name: "checkout flow" } })).status).toBe(409);
    expect((await raw("/api/diagrams", { method: "POST", body: { name: "!!" } })).status).toBe(400);
    expect((await diagrams()).diagrams.map((d) => d.name)).toContain("checkout-flow.arch.yaml");
  });

  test("deleting a diagram removes its file and its chat", async () => {
    await start({ turns: [[{ text: "Hi." }], [{ text: "Fresh." }]] });
    writeFileSync(join(dir, "old.arch.yaml"), SPEC);
    await send("old.arch.yaml", "hello");
    expect((await raw("/api/diagrams/old.arch.yaml", { method: "DELETE" })).status).toBe(204);
    expect(existsSync(join(dir, "old.arch.yaml"))).toBe(false);
    expect((await raw("/api/diagrams/old.arch.yaml/state")).status).toBe(404);
    writeFileSync(join(dir, "old.arch.yaml"), SPEC);
    expect(JSON.parse((await raw("/api/diagrams/old.arch.yaml/chat")).body).messages).toEqual([]);
  });

  test("unknown names and paths are not found", async () => {
    writeFileSync(join(dir, "..", "secrets.arch.yaml"), "secret");
    await start();
    for (const name of ["missing.arch.yaml", "..%2Fsecrets.arch.yaml", "notes.md", "%2E%2E%2Fsecrets.arch.yaml", "%ZZ"]) {
      expect((await raw(`/api/diagrams/${name}/state`)).status).toBe(404);
      expect((await raw(`/api/diagrams/${name}/spec`, { method: "PUT", body: { text: "x", baseVersion: "missing" } })).status).toBe(404);
    }
    expect(readFileSync(join(dir, "..", "secrets.arch.yaml"), "utf8")).toBe("secret");
    rmSync(join(dir, "..", "secrets.arch.yaml"));
  });

  test("a single-file studio can't create or delete diagrams", async () => {
    await start({ specPath: join(dir, "checkout.arch.yaml") });
    expect((await diagrams()).mode).toBe("file");
    expect((await diagrams()).diagrams.map((d) => d.name)).toEqual(["checkout.arch.yaml"]);
    expect((await raw("/api/diagrams", { method: "POST", body: { name: "x" } })).status).toBe(405);
    expect((await raw("/api/diagrams/checkout.arch.yaml", { method: "DELETE" })).status).toBe(405);
    expect((await raw("/api/diagrams/data.arch.yaml/state")).status).toBe(404);
  });
});

describe("conversations per diagram", () => {
  test("each diagram keeps its own conversation", async () => {
    await start({ turns: [[{ text: "About checkout." }], [{ text: "About data." }]] });
    await send("checkout.arch.yaml", "one");
    await send("data.arch.yaml", "two");
    const checkout = JSON.parse((await raw("/api/diagrams/checkout.arch.yaml/chat")).body);
    const data = JSON.parse((await raw("/api/diagrams/data.arch.yaml/chat")).body);
    expect(checkout.messages.map((m: { text: string }) => m.text)).toEqual(["one", "About checkout."]);
    expect(data.messages.map((m: { text: string }) => m.text)).toEqual(["two", "About data."]);
  });

  test("one turn runs at a time across the workspace, and the refusal names the busy diagram", async () => {
    await start({ turns: [[{ text: "Working" }, { waitForAbort: true }]] });
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    const first = send("checkout.arch.yaml", "slow", () => started());
    await running;
    const second = await send("data.arch.yaml", "quick");
    expect(second.status).toBe(409);
    expect(second.body).toContain("checkout.arch.yaml");
    expect(JSON.parse((await raw("/api/diagrams/data.arch.yaml/chat")).body)).toMatchObject({ running: false, busy: "checkout.arch.yaml" });
    expect((await raw("/api/diagrams/checkout.arch.yaml", { method: "DELETE" })).status).toBe(409);
    await raw("/api/diagrams/checkout.arch.yaml/chat/stop", { method: "POST", body: {} });
    await first;
    expect(JSON.parse((await raw("/api/diagrams/data.arch.yaml/chat")).body).busy).toBeNull();
  });
});

describe("watching a workspace", () => {
  test("a file written into the workspace is listed and announced", async () => {
    await start();
    const sub = await subscribe();
    writeFileSync(join(dir, "billing.arch.yaml"), "title: Billing\n");
    await until(() => sub.events.some((e) => e.event === "diagrams"));
    sub.close();
    expect((await diagrams()).diagrams.map((d) => d.name)).toContain("billing.arch.yaml");
    expect(sub.events.filter((e) => e.event === "spec")).toEqual([]);
  });

  test("an outside edit announces that diagram only", async () => {
    await start();
    const sub = await subscribe();
    const version = versionOf("title: Data\nnodes: {}\n");
    writeFileSync(join(dir, "data.arch.yaml"), "title: Data\nnodes: {}\n");
    await until(() => sub.events.some((e) => (e.data as { version?: string }).version === version));
    await wait(200);
    sub.close();
    // A loaded machine can see the file half-written first, so check the last announcement and who was announced.
    expect(sub.events.at(-1)).toEqual({ event: "spec", data: { diagram: "data.arch.yaml", version } });
    expect(sub.events.every((e) => e.event === "diagrams" || (e.data as { diagram: string }).diagram === "data.arch.yaml")).toBe(true);
  });

  test("the studio's own create and save announce the list, not a spec change", async () => {
    await start();
    const sub = await subscribe();
    await raw("/api/diagrams", { method: "POST", body: { name: "New one" } });
    await raw("/api/diagrams/new-one.arch.yaml/spec", { method: "PUT", body: { text: "title: Renamed\n", baseVersion: versionOf(EXAMPLE_SPEC) } });
    await wait(400);
    sub.close();
    expect(sub.events.filter((e) => e.event === "spec")).toEqual([]);
    expect(sub.events.some((e) => e.event === "diagrams")).toBe(true);
  });
});
