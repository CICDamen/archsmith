// The studio server's HTTP API, as the page uses it.
import { TurnRejected, type ChatSnapshot } from "./chat-controller.js";
import type { DiskSpec, SaveResult } from "./controller.js";
import type { FeedbackRecord, ProposeResult, Rating, RatingDetails, RatingTarget } from "./feedback-controller.js";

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

async function failure(res: Response): Promise<Error> {
  return new Error((await res.text()) || `the server answered ${res.status}`);
}

export async function listFeedback(): Promise<{ records: FeedbackRecord[]; dir: string }> {
  const res = await fetch("/api/feedback", { cache: "no-store" });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as { records: FeedbackRecord[]; dir: string };
}

export async function saveFeedback(target: RatingTarget, rating: Rating, details: RatingDetails): Promise<FeedbackRecord> {
  const res = await fetch("/api/feedback", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ ...target, rating, ...details }) });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as FeedbackRecord;
}

export async function deleteFeedback(id: string): Promise<void> {
  const res = await fetch(`/api/feedback/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) throw await failure(res);
}

/** A rating's stored spec text, or the text before its turn; undefined when it has none. */
export async function feedbackSpec(id: string, which: "spec" | "before" = "spec"): Promise<string | undefined> {
  const res = await fetch(`/api/feedback/${encodeURIComponent(id)}/${which}`, { cache: "no-store" });
  if (res.status === 404) return undefined;
  if (!res.ok) throw await failure(res);
  return res.text();
}

export async function loadLessons(): Promise<string> {
  const res = await fetch("/api/lessons", { cache: "no-store" });
  if (!res.ok) throw await failure(res);
  return ((await res.json()) as { text: string }).text;
}

export async function saveLessons(text: string): Promise<void> {
  const res = await fetch("/api/lessons", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ text }) });
  if (!res.ok) throw await failure(res);
}

export async function proposeLessons(): Promise<ProposeResult> {
  const res = await fetch("/api/lessons/propose", { method: "POST", headers: JSON_HEADERS, body: "{}" });
  if (res.ok || res.status === 502) return (await res.json()) as ProposeResult;
  if (res.status === 409) return { status: "error", error: { kind: "other", message: "Learn from feedback is already running, maybe in another tab." } };
  throw await failure(res);
}

export async function decideLessons(runId: string, decisions: { index: number; accept: boolean; text?: string }[]): Promise<{ lessons: string }> {
  const res = await fetch("/api/lessons/decide", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ runId, decisions }) });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as { lessons: string };
}

/** The key the server stores a diagram rating under. */
export async function diagramKey(specText: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(specText));
  return `diagram:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
