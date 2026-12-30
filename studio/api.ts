// The studio server's HTTP API, as the page uses it.
import type { DiskSpec, SaveResult } from "./controller.js";

export interface ServerState {
  spec: { path: string; text: string | null; version: string };
  catalogs: { name: string; text: string }[];
}

export async function fetchState(): Promise<ServerState> {
  const res = await fetch("/api/state", { cache: "no-store" });
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  return (await res.json()) as ServerState;
}

export async function fetchSpec(): Promise<DiskSpec> {
  const { spec } = await fetchState();
  return { text: spec.text, version: spec.version };
}

export async function saveSpec(text: string, baseVersion: string): Promise<SaveResult> {
  const res = await fetch("/api/spec", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, baseVersion }),
  });
  if (res.status === 200 || res.status === 409) {
    const { version } = (await res.json()) as { version: string };
    return { ok: res.status === 200, version };
  }
  throw new Error((await res.text()) || `the server answered ${res.status}`);
}

export interface ServerEvents {
  spec(version: string): void;
  catalog(name: string): void;
  connection(connected: boolean): void;
}

export function subscribe(handlers: ServerEvents): () => void {
  const source = new EventSource("/api/events");
  source.addEventListener("spec", (e) => handlers.spec((JSON.parse((e as MessageEvent<string>).data) as { version: string }).version));
  source.addEventListener("catalog", (e) => handlers.catalog((JSON.parse((e as MessageEvent<string>).data) as { name: string }).name));
  source.addEventListener("open", () => handlers.connection(true));
  source.addEventListener("error", () => handlers.connection(false));
  return () => source.close();
}
