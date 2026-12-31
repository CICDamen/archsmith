import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { request, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { MISSING_VERSION, startStudioServer, versionOf, type StudioServer, type StudioState } from "../src/cli/studio-server.js";

const ASSETS = join(import.meta.dirname, "../dist/studio");
const SPEC = "title: T\nnodes:\n  docs: { service: aws-s3 }\n";

let dir: string;
let server: StudioServer | undefined;
let diagram = "spec.arch.yaml";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "archsmith-studio-"));
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function start(specName = "spec.arch.yaml", catalogs: string[] = []) {
  diagram = specName;
  server = await startStudioServer({
    specPath: join(dir, specName),
    catalogPaths: catalogs.map((c) => join(dir, c)),
    port: 0,
    assetsDir: ASSETS,
    settleMs: 40,
  });
  return server;
}

/** A raw request, so tests can send any Host header (fetch does not allow it). */
function raw(path: string, opts: { method?: string; host?: string | null; body?: string; type?: string } = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const headers: Record<string, string> = {};
    if (opts.host !== null) headers.host = opts.host ?? `127.0.0.1:${server!.port}`;
    if (opts.type) headers["content-type"] = opts.type;
    const req = request({ host: "127.0.0.1", port: server!.port, path, method: opts.method ?? "GET", headers, setHost: false }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode!, body }));
    });
    req.on("error", reject);
    req.end(opts.body);
  });
}

const getState = async () => JSON.parse((await raw(`/api/diagrams/${diagram}/state`)).body) as StudioState;
const put = (body: unknown) => raw(`/api/diagrams/${diagram}/spec`, { method: "PUT", body: JSON.stringify(body), type: "application/json" });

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
    req.on("error", (e) => (e.message.includes("socket hang up") ? undefined : reject(e)));
    req.end();
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("versions", () => {
  test("content hash, or missing", () => {
    expect(versionOf(null)).toBe(MISSING_VERSION);
    expect(versionOf("a")).toMatch(/^[0-9a-f]{64}$/);
    expect(versionOf("a")).toBe(versionOf("a"));
    expect(versionOf("a")).not.toBe(versionOf("b"));
  });
});

describe("GET /api/state", () => {
  test("existing spec and catalogs in startup order", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    writeFileSync(join(dir, "b.yaml"), "entries: []\n# b\n");
    writeFileSync(join(dir, "a.yaml"), "entries: []\n# a\n");
    await start("spec.arch.yaml", ["b.yaml", "a.yaml"]);
    const state = await getState();
    expect(state.spec.text).toBe(SPEC);
    expect(state.spec.version).toBe(versionOf(SPEC));
    expect(state.spec.path).toBe(join(dir, "spec.arch.yaml"));
    expect(state.catalogs.map((c) => c.text)).toEqual(["entries: []\n# b\n", "entries: []\n# a\n"]);
    expect(state.catalogs.map((c) => c.name)).toEqual([join(dir, "b.yaml"), join(dir, "a.yaml")]);
  });

  test("missing spec", async () => {
    await start("new.arch.yaml");
    const state = await getState();
    expect(state.spec.text).toBeNull();
    expect(state.spec.version).toBe(MISSING_VERSION);
  });
});

describe("PUT /api/spec", () => {
  test("matching base version writes the file", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    await start();
    const res = await put({ text: "title: New\n", baseVersion: versionOf(SPEC) });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ version: versionOf("title: New\n") });
    expect(readFileSync(join(dir, "spec.arch.yaml"), "utf8")).toBe("title: New\n");
  });

  test("stale base version leaves the file untouched", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    await start();
    const res = await put({ text: "title: Mine\n", baseVersion: versionOf("something older") });
    expect(res.status).toBe(409);
    expect(JSON.parse(res.body)).toEqual({ version: versionOf(SPEC) });
    expect(readFileSync(join(dir, "spec.arch.yaml"), "utf8")).toBe(SPEC);
  });

  test("creates a missing file with baseVersion missing", async () => {
    await start("new.arch.yaml");
    const res = await put({ text: SPEC, baseVersion: MISSING_VERSION });
    expect(res.status).toBe(200);
    expect(readFileSync(join(dir, "new.arch.yaml"), "utf8")).toBe(SPEC);
  });

  test("rejects bodies that are not JSON", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    await start();
    expect((await raw(`/api/diagrams/${diagram}/spec`, { method: "PUT", body: "title: x", type: "text/plain" })).status).toBe(415);
    expect((await raw(`/api/diagrams/${diagram}/spec`, { method: "PUT", body: "{", type: "application/json" })).status).toBe(400);
    expect((await put({ text: 1, baseVersion: "x" })).status).toBe(400);
    expect(readFileSync(join(dir, "spec.arch.yaml"), "utf8")).toBe(SPEC);
  });
});

describe("static routes", () => {
  test("serves the page", async () => {
    await start();
    const res = await raw("/");
    expect(res.status).toBe(200);
    expect(res.body).toBe(readFileSync(join(ASSETS, "index.html"), "utf8"));
    expect((await raw("/studio.js")).status).toBe(200);
  });

  test("serves the manifest and every icon the manifest and page name, byte for byte", async () => {
    await start();
    const res = await fetch(`${server!.url}manifest.webmanifest`);
    expect(res.headers.get("content-type")).toBe("application/manifest+json");
    const manifest = (await res.json()) as { name: string; display: string; start_url: string; icons: { src: string; sizes: string; purpose: string }[] };
    expect(manifest).toMatchObject({ name: "archsmith", display: "standalone", start_url: "/" });
    expect(manifest.icons.map((i) => i.purpose).sort()).toEqual(["any", "any", "maskable"]);
    const page = readFileSync(join(ASSETS, "index.html"), "utf8");
    const linked = [...page.matchAll(/href="(\/icons\/[^"]+)"/g)].map((m) => m[1]!);
    expect(linked).toContain("/icons/apple-touch-icon.png");
    for (const src of [...manifest.icons.map((i) => i.src), ...linked, "/icons/logo.svg"]) {
      const icon = await fetch(`${server!.url}${src.slice(1)}`);
      expect(icon.status, src).toBe(200);
      expect(Buffer.from(await icon.arrayBuffer()).equals(readFileSync(join(ASSETS, src)))).toBe(true);
    }
  });

  test("everything else is 404", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    await start();
    for (const path of ["/api/spec/../package.json", "/../package.json", "/etc/passwd", "/spec.arch.yaml", "/api/specs"]) {
      expect((await raw(path)).status, path).toBe(404);
    }
  });
});

describe("Host check", () => {
  test("allows localhost and loopback addresses, with or without a port", async () => {
    await start();
    expect((await raw(`/api/diagrams/${diagram}/state`, { host: `localhost:${server!.port}` })).status).toBe(200);
    expect((await raw(`/api/diagrams/${diagram}/state`, { host: `127.0.0.1:${server!.port}` })).status).toBe(200);
    expect((await raw(`/api/diagrams/${diagram}/state`, { host: "LOCALHOST" })).status).toBe(200);
    expect((await raw(`/api/diagrams/${diagram}/state`, { host: `[::1]:${server!.port}` })).status).toBe(200);
  });

  test("refuses other hosts and reads or writes nothing", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    await start();
    for (const host of [`attacker.example:${server!.port}`, "attacker.example", "127.0.0.1.attacker.example", null]) {
      // Node answers a request without a Host header with 400 before the studio's check runs.
      const refused = host === null ? [400, 403] : [403];
      const read = await raw(`/api/diagrams/${diagram}/state`, { host });
      expect(refused).toContain(read.status);
      expect(read.body).not.toContain("docs");
      const write = await raw(`/api/diagrams/${diagram}/spec`, {
        host,
        method: "PUT",
        type: "application/json",
        body: JSON.stringify({ text: "pwned", baseVersion: versionOf(SPEC) }),
      });
      expect(refused).toContain(write.status);
    }
    expect(readFileSync(join(dir, "spec.arch.yaml"), "utf8")).toBe(SPEC);
  });
});

describe("change events", () => {
  test("a rename-over save sends exactly one spec event", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    await start();
    const sub = await subscribe();
    const tmp = join(dir, ".spec.tmp");
    writeFileSync(tmp, "title: Changed\n");
    renameSync(tmp, join(dir, "spec.arch.yaml"));
    await sleep(400);
    sub.close();
    expect(sub.events).toEqual([{ event: "spec", data: { diagram, version: versionOf("title: Changed\n") } }]);
  });

  test("touching without changing content sends nothing", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    await start();
    const sub = await subscribe();
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    utimesSync(join(dir, "spec.arch.yaml"), new Date(), new Date());
    await sleep(400);
    sub.close();
    expect(sub.events).toEqual([]);
  });

  test("the studio's own save sends no event", async () => {
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    await start();
    const sub = await subscribe();
    await put({ text: "title: Saved\n", baseVersion: versionOf(SPEC) });
    await sleep(400);
    sub.close();
    expect(sub.events).toEqual([]);
  });

  test("a catalog edit sends a catalog event", async () => {
    mkdirSync(join(dir, "catalogs"));
    writeFileSync(join(dir, "spec.arch.yaml"), SPEC);
    writeFileSync(join(dir, "catalogs/mine.yaml"), "entries: []\n");
    await start("spec.arch.yaml", ["catalogs/mine.yaml"]);
    const sub = await subscribe();
    writeFileSync(join(dir, "catalogs/mine.yaml"), "entries: []\n# edited\n");
    await sleep(400);
    sub.close();
    expect(sub.events).toEqual([{ event: "catalog", data: { name: join(dir, "catalogs/mine.yaml") } }]);
  });

  test("creating a missing spec sends a spec event", async () => {
    await start("new.arch.yaml");
    const sub = await subscribe();
    writeFileSync(join(dir, "new.arch.yaml"), SPEC);
    await sleep(400);
    sub.close();
    expect(sub.events).toEqual([{ event: "spec", data: { diagram, version: versionOf(SPEC) } }]);
    expect(existsSync(join(dir, "new.arch.yaml"))).toBe(true);
  });
});
