import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The one account that may sign in to the studio. */
export interface StudioLogin {
  username: string;
  password: string;
}

export const SESSION_COOKIE = "archsmith_session";
const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
/** Failed sign-ins allowed in one window before sign-in pauses for the rest of it. */
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

const digest = (text: string) => createHash("sha256").update(text).digest();

function sameText(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

/**
 * Reads the secret that signs sessions from `dir`, creating it on first use, so
 * sessions outlast a restart. Falls back to a secret for this run when the
 * directory can't be written.
 */
function sessionSecret(dir: string): Buffer {
  const file = join(dir, "session-key");
  try {
    const stored = Buffer.from(readFileSync(file, "utf8").trim(), "hex");
    if (stored.length >= 32) return stored;
  } catch {
    // Created below.
  }
  const fresh = randomBytes(32);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `${fresh.toString("hex")}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
  } catch {
    // Sessions then end when the studio stops.
  }
  return fresh;
}

/** The cookie values sent with a request, by name. */
export function cookies(header: string | undefined): Map<string, string> {
  const found = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) found.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  return found;
}

/**
 * Signs and checks sessions for the studio's single account. A session is its
 * expiry time and a signature; the signing key depends on the password, so a
 * new password ends every session.
 */
export class StudioAuth {
  private readonly key: Buffer;
  private failures: number[] = [];

  constructor(
    private readonly login: StudioLogin,
    secretDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.key = createHmac("sha256", sessionSecret(secretDir)).update(`${login.username}\0${login.password}`).digest();
  }

  /** How long a session lasts, in seconds. */
  readonly maxAgeSeconds = SESSION_MS / 1000;

  private sign(expires: string): string {
    return createHmac("sha256", this.key).update(expires).digest("base64url");
  }

  /** True when the Cookie header holds a session that is signed and not expired. */
  hasSession(cookieHeader: string | undefined): boolean {
    const value = cookies(cookieHeader).get(SESSION_COOKIE);
    if (!value) return false;
    const [expires, signature] = value.split(".");
    if (!expires || !signature || !/^\d+$/.test(expires)) return false;
    if (!sameText(signature, this.sign(expires))) return false;
    return Number(expires) > this.now();
  }

  /** Seconds until sign-in opens again after too many failures, or 0. */
  retryAfter(): number {
    const now = this.now();
    this.failures = this.failures.filter((t) => now - t < FAILURE_WINDOW_MS);
    if (this.failures.length < MAX_FAILURES) return 0;
    return Math.ceil((this.failures[0]! + FAILURE_WINDOW_MS - now) / 1000);
  }

  /** A new session's cookie value when the credentials match, otherwise null. */
  signIn(username: string, password: string): string | null {
    // Compare both, always, so the answer takes as long whichever is wrong.
    const userOk = sameText(username, this.login.username);
    const passwordOk = sameText(password, this.login.password);
    if (!userOk || !passwordOk) {
      this.failures.push(this.now());
      return null;
    }
    this.failures = [];
    const expires = String(this.now() + SESSION_MS);
    return `${expires}.${this.sign(expires)}`;
  }
}
