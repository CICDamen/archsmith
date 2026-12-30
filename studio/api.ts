// The studio server's HTTP API, as the page uses it.
import { TurnRejected, type ChatSnapshot } from "./chat-controller.js";
import type { DiskSpec, SaveResult } from "./controller.js";

export interface ServerState {
  spec: { path: string; text: string | null; version: string };
  catalogs: { name: string; text: string; icons: Record<string, string> }[];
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

const JSON_HEADERS = { "content-type": "application/json" };

export async function sendTurn(message: string, specText: string, model: string | undefined): Promise<AsyncIterable<string>> {
  const res = await fetch("/api/chat", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ message, specText, model }) });
  if (!res.ok || !res.body) {
    const text = await res.text();
    throw new TurnRejected(res.status, res.status === 409 ? "Claude is already working on a turn, maybe in another tab." : text || `the server answered ${res.status}`);
  }
  const body = res.body.pipeThrough(new TextDecoderStream());
  return {
    async *[Symbol.asyncIterator]() {
      const reader = body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          yield value;
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
}

export async function stopTurn(): Promise<void> {
  await fetch("/api/chat/stop", { method: "POST", headers: JSON_HEADERS, body: "{}" });
}

export async function loadChat(): Promise<ChatSnapshot> {
  const res = await fetch("/api/chat", { cache: "no-store" });
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  return (await res.json()) as ChatSnapshot;
}

export async function setChatModel(model: string): Promise<void> {
  const res = await fetch("/api/chat/model", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ model }) });
  if (!res.ok) throw new Error((await res.text()) || `the server answered ${res.status}`);
}

export async function resetChat(): Promise<void> {
  const res = await fetch("/api/chat", { method: "DELETE" });
  if (!res.ok) throw new Error((await res.text()) || `the server answered ${res.status}`);
}
