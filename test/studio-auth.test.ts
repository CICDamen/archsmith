import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { SESSION_COOKIE, StudioAuth } from "../src/cli/studio-auth.js";
import { startStudioServer, type StudioServer } from "../src/cli/studio-server.js";
import { FakeModel } from "./fake-model.js";

const ASSETS = join(import.meta.dirname, "../dist/studio");
const LOGIN = { username: "casper", password: "correct horse battery" };

let dir: string;
let server: StudioServer | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "archsmith-auth-"));
  writeFileSync(join(dir, "checkout.arch.yaml"), "title: Checkout\nnodes:\n  api: { service: aws-lambda }\n");
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function start(login: typeof LOGIN | null = LOGIN) {
  server = await startStudioServer({ workspaceDir: dir, catalogPaths: [], port: 0, assetsDir: ASSETS, chatModel: new FakeModel([]), login: login ?? undefined });
}

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function call(path: string, opts: { method?: string; cookie?: string; form?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: `127.0.0.1:${server!.port}`, ...opts.headers };
    if (opts.cookie) headers.cookie = opts.cookie;
    if (opts.form) headers["content-type"] = "application/x-www-form-urlencoded";
    const req = request({ host: "127.0.0.1", port: server!.port, path, method: opts.method ?? "GET", headers, setHost: false }, (res) => {
      let body = "";
      res.on("data", (c: Buffer) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end(opts.form ? new URLSearchParams(opts.form).toString() : undefined);
  });
}

const setCookie = (r: Reply) => ((r.headers["set-cookie"] as string[] | undefined) ?? [])[0] ?? "";
const signIn = (form: Record<string, string>, headers?: Record<string, string>) => call("/login", { method: "POST", form, headers });

async function session(): Promise<string> {
  const r = await signIn({ ...LOGIN, next: "/" });
  return setCookie(r).split(";")[0]!;
}

describe("studio sign-in", () => {
  test("without a login, the studio opens directly and /login goes home", async () => {
    await start(null);
    expect((await call("/")).status).toBe(200);
    expect((await call("/api/diagrams")).status).toBe(200);
    expect(JSON.parse((await call("/api/session")).body)).toEqual({ signIn: false });
    const login = await call("/login");
    expect(login.status).toBe(303);
    expect(login.headers.location).toBe("/");
  });

  test("without a session, pages go to the sign-in page and the API answers 401", async () => {
    await start();
    const home = await call("/");
    expect(home.status).toBe(303);
    expect(home.headers.location).toBe("/login");
    const deep = await call("/?diagram=checkout.arch.yaml");
    expect(deep.headers.location).toBe(`/login?next=${encodeURIComponent("/?diagram=checkout.arch.yaml")}`);
    for (const path of ["/api/diagrams", "/api/session", "/api/events", "/api/feedback", "/studio.js"]) expect((await call(path)).status, path).toBe(401);
    expect((await call("/api/diagrams", { method: "POST" })).status).toBe(401);
  });

  test("the sign-in page, its stylesheet, icons, manifest and /healthz need no session", async () => {
    await start();
    const page = await call("/login?next=/%3Fdiagram%3Dcheckout.arch.yaml");
    expect(page.status).toBe(200);
    expect(page.body).toContain("Sign in");
    expect(page.body).toContain('value="/?diagram=checkout.arch.yaml"');
    expect(page.body).toMatch(/role="alert" class="[^"]*" hidden>/);
    for (const path of ["/studio.css", "/manifest.webmanifest", "/icons/logo.svg", "/icons/apple-touch-icon.png", "/healthz"]) expect((await call(path)).status, path).toBe(200);
  });

  test("a wrong username or password shows the page again with a reason and sets no cookie", async () => {
    await start();
    const forms: Record<string, string>[] = [{ username: LOGIN.username, password: "nope" }, { username: "someone", password: LOGIN.password }, {}];
    for (const form of forms) {
      const r = await signIn(form);
      expect(r.status).toBe(401);
      expect(r.body).toContain("That username and password don&#39;t match.");
      expect(r.headers["set-cookie"]).toBeUndefined();
    }
    expect((await signIn({ username: '"><script>x</script>', password: "nope" })).body).toContain('value="&#34;&#62;&#60;script&#62;x&#60;/script&#62;"');
  });

  test("the right login sets an HttpOnly session cookie and returns to the page asked for", async () => {
    await start();
    const r = await signIn({ ...LOGIN, next: "/?diagram=checkout.arch.yaml" });
    expect(r.status).toBe(303);
    expect(r.headers.location).toBe("/?diagram=checkout.arch.yaml");
    const cookie = setCookie(r);
    expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=\\d+\\.[\\w-]+; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000$`));
    const jar = cookie.split(";")[0]!;
    expect((await call("/", { cookie: jar })).status).toBe(200);
    expect((await call("/api/diagrams", { cookie: jar })).status).toBe(200);
    expect(JSON.parse((await call("/api/session", { cookie: jar })).body)).toEqual({ signIn: true });
    const again = await call("/login?next=/x", { cookie: jar });
    expect(again.status).toBe(303);
    expect(again.headers.location).toBe("/x");
  });

  test("behind an HTTPS proxy the cookie is Secure", async () => {
    await start();
    expect(setCookie(await signIn(LOGIN, { "x-forwarded-proto": "https" }))).toContain("; Secure");
  });

  test.each(["//evil.example/", "https://evil.example/", "/\\evil.example", "evil"])("sign-in never returns to %s", async (next) => {
    await start();
    expect((await signIn({ ...LOGIN, next })).headers.location).toBe("/");
  });

  test("a changed or foreign cookie is no session", async () => {
    await start();
    const jar = await session();
    const [name, value] = jar.split("=");
    const [expires, signature] = value!.split(".");
    for (const bad of [`${name}=${Number(expires) + 1000}.${signature}`, `${name}=${expires}.${signature!.slice(1)}x`, `${name}=garbage`, "other=1"]) {
      expect((await call("/api/diagrams", { cookie: bad })).status, bad).toBe(401);
    }
  });

  test("signing out clears the cookie", async () => {
    await start();
    const r = await call("/logout", { method: "POST", cookie: await session() });
    expect(r.status).toBe(303);
    expect(r.headers.location).toBe("/login");
    expect(setCookie(r)).toMatch(new RegExp(`^${SESSION_COOKIE}=; .*Max-Age=0`));
  });

  test("sign-in and sign-out posted from another site are refused", async () => {
    await start();
    expect((await signIn(LOGIN, { origin: "https://evil.example" })).status).toBe(403);
    expect((await call("/logout", { method: "POST", headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await signIn(LOGIN, { origin: `http://127.0.0.1:${server!.port}` })).status).toBe(303);
  });

  test("ten failures pause sign-in, even for the right password", async () => {
    await start();
    for (let i = 0; i < 10; i++) expect((await signIn({ username: "x", password: "y" })).status).toBe(401);
    const r = await signIn(LOGIN);
    expect(r.status).toBe(429);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    expect(r.body).toContain("Too many failed attempts");
  });
});

describe("StudioAuth", () => {
  const cookieOf = (value: string) => `${SESSION_COOKIE}=${value}`;

  test("a session lasts 30 days", () => {
    let now = 1_000_000;
    const auth = new StudioAuth(LOGIN, dir, () => now);
    const value = auth.signIn(LOGIN.username, LOGIN.password)!;
    now += 29 * 24 * 3600 * 1000;
    expect(auth.hasSession(cookieOf(value))).toBe(true);
    now += 2 * 24 * 3600 * 1000;
    expect(auth.hasSession(cookieOf(value))).toBe(false);
  });

  test("sessions outlast a restart, and a new password ends them", () => {
    const value = new StudioAuth(LOGIN, dir).signIn(LOGIN.username, LOGIN.password)!;
    expect(new StudioAuth(LOGIN, dir).hasSession(cookieOf(value))).toBe(true);
    expect(new StudioAuth({ ...LOGIN, password: "a new one" }, dir).hasSession(cookieOf(value))).toBe(false);
    expect(statSync(join(dir, "session-key")).mode & 0o777).toBe(0o600);
  });

  test("the failure window passes", () => {
    let now = 0;
    const auth = new StudioAuth(LOGIN, dir, () => now);
    for (let i = 0; i < 10; i++) auth.signIn("x", "y");
    expect(auth.retryAfter()).toBe(15 * 60);
    now += 15 * 60 * 1000;
    expect(auth.retryAfter()).toBe(0);
  });
});
