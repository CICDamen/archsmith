// The studio server's HTTP API, as the page uses it.
import { TurnRejected, type ChatSnapshot } from "./chat-controller.js";
import type { DiskSpec, SaveResult } from "./controller.js";
import type { FeedbackRecord, ProposeResult, Rating, RatingDetails, RatingTarget } from "./feedback-controller.js";
import type { DiagramEntry, DiagramList } from "./workspace.js";

export interface ServerState {
  spec: { path: string; text: string | null; version: string };
  catalogs: { name: string; text: string; icons: Record<string, string> }[];
}

/** Opens the sign-in page, coming back to this page afterwards. */
function toSignIn(): void {
  location.assign(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
}

/** `fetch`, sending the page to the sign-in page when the session has ended. */
async function signedFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status === 401) toSignIn();
  return res;
}

/** Whether the studio asks for a sign-in, so the page offers a way to sign out. */
export async function fetchSession(): Promise<{ signIn: boolean }> {
  const res = await signedFetch("/api/session", { cache: "no-store" });
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  return (await res.json()) as { signIn: boolean };
}

/** The base of a diagram's routes. */
const diagramPath = (diagram: string) => `/api/diagrams/${encodeURIComponent(diagram)}`;

export async function fetchDiagrams(): Promise<DiagramList> {
  const res = await signedFetch("/api/diagrams", { cache: "no-store" });
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  return (await res.json()) as DiagramList;
}

export type CreateResult = { ok: true; diagram: DiagramEntry } | { ok: false; error: string };

/** Creates a diagram from a name; a taken or unusable name comes back as the server's reason. */
export async function createDiagram(name: string): Promise<CreateResult> {
  const res = await signedFetch("/api/diagrams", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ name }) });
  if (res.status === 201) return { ok: true, diagram: (await res.json()) as DiagramEntry };
  if (res.status === 400 || res.status === 409) return { ok: false, error: await res.text() };
  throw await failure(res);
}

export async function deleteDiagram(diagram: string): Promise<void> {
  const res = await signedFetch(diagramPath(diagram), { method: "DELETE" });
  if (!res.ok) throw await failure(res);
}

export async function fetchState(diagram: string): Promise<ServerState> {
  const res = await signedFetch(`${diagramPath(diagram)}/state`, { cache: "no-store" });
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  return (await res.json()) as ServerState;
}

export async function fetchSpec(diagram: string): Promise<DiskSpec> {
  const { spec } = await fetchState(diagram);
  return { text: spec.text, version: spec.version };
}

export async function saveSpec(diagram: string, text: string, baseVersion: string): Promise<SaveResult> {
  const res = await signedFetch(`${diagramPath(diagram)}/spec`, {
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
  /** A diagram's file changed outside the studio. */
  spec(diagram: string, version: string): void;
  /** Diagrams were added, removed or retitled. */
  diagrams(): void;
  catalog(name: string): void;
  connection(connected: boolean): void;
}

export function subscribe(handlers: ServerEvents): () => void {
  const source = new EventSource("/api/events");
  source.addEventListener("spec", (e) => {
    const { diagram, version } = JSON.parse((e as MessageEvent<string>).data) as { diagram: string; version: string };
    handlers.spec(diagram, version);
  });
  source.addEventListener("diagrams", () => handlers.diagrams());
  source.addEventListener("catalog", (e) => handlers.catalog((JSON.parse((e as MessageEvent<string>).data) as { name: string }).name));
  source.addEventListener("open", () => handlers.connection(true));
  source.addEventListener("error", () => {
    handlers.connection(false);
    // An ended session also closes the stream; check, and go to the sign-in page if so.
    void signedFetch("/api/session", { cache: "no-store" }).catch(() => undefined);
  });
  return () => source.close();
}

const JSON_HEADERS = { "content-type": "application/json" };

/** Starts a turn; a refusal carries the server's reason, such as which diagram Claude is busy with. */
export async function sendTurn(diagram: string, message: string, specText: string, model: string | undefined): Promise<AsyncIterable<string>> {
  const res = await signedFetch(`${diagramPath(diagram)}/chat`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ message, specText, model }) });
  if (!res.ok || !res.body) {
    const text = await res.text();
    throw new TurnRejected(res.status, text || `the server answered ${res.status}`);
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

export async function stopTurn(diagram: string): Promise<void> {
  await signedFetch(`${diagramPath(diagram)}/chat/stop`, { method: "POST", headers: JSON_HEADERS, body: "{}" });
}

export async function loadChat(diagram: string): Promise<ChatSnapshot> {
  const res = await signedFetch(`${diagramPath(diagram)}/chat`, { cache: "no-store" });
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  return (await res.json()) as ChatSnapshot;
}

export async function setChatModel(model: string): Promise<void> {
  const res = await signedFetch("/api/chat/model", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ model }) });
  if (!res.ok) throw new Error((await res.text()) || `the server answered ${res.status}`);
}

export async function resetChat(diagram: string): Promise<void> {
  const res = await signedFetch(`${diagramPath(diagram)}/chat`, { method: "DELETE" });
  if (!res.ok) throw new Error((await res.text()) || `the server answered ${res.status}`);
}

async function failure(res: Response): Promise<Error> {
  return new Error((await res.text()) || `the server answered ${res.status}`);
}

export async function listFeedback(): Promise<{ records: FeedbackRecord[]; dir: string }> {
  const res = await signedFetch("/api/feedback", { cache: "no-store" });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as { records: FeedbackRecord[]; dir: string };
}

/** Saves a rating; a diagram rating names the diagram it rates. */
export async function saveFeedback(diagram: string, target: RatingTarget, rating: Rating, details: RatingDetails): Promise<FeedbackRecord> {
  const body = { ...target, ...(target.subject === "diagram" ? { diagram } : {}), rating, ...details };
  const res = await signedFetch("/api/feedback", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as FeedbackRecord;
}

export async function deleteFeedback(id: string): Promise<void> {
  const res = await signedFetch(`/api/feedback/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok) throw await failure(res);
}

/** A rating's stored spec text, or the text before its turn; undefined when it has none. */
export async function feedbackSpec(id: string, which: "spec" | "before" = "spec"): Promise<string | undefined> {
  const res = await signedFetch(`/api/feedback/${encodeURIComponent(id)}/${which}`, { cache: "no-store" });
  if (res.status === 404) return undefined;
  if (!res.ok) throw await failure(res);
  return res.text();
}

export async function loadLessons(): Promise<string> {
  const res = await signedFetch("/api/lessons", { cache: "no-store" });
  if (!res.ok) throw await failure(res);
  return ((await res.json()) as { text: string }).text;
}

export async function saveLessons(text: string): Promise<void> {
  const res = await signedFetch("/api/lessons", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ text }) });
  if (!res.ok) throw await failure(res);
}

export async function proposeLessons(): Promise<ProposeResult> {
  const res = await signedFetch("/api/lessons/propose", { method: "POST", headers: JSON_HEADERS, body: "{}" });
  if (res.ok || res.status === 502) return (await res.json()) as ProposeResult;
  if (res.status === 409) return { status: "error", error: { kind: "other", message: "Learn from feedback is already running, maybe in another tab." } };
  throw await failure(res);
}

export async function decideLessons(runId: string, decisions: { index: number; accept: boolean; text?: string }[]): Promise<{ lessons: string }> {
  const res = await signedFetch("/api/lessons/decide", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ runId, decisions }) });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as { lessons: string };
}

/** The key the server stores a diagram rating under. */
export async function diagramKey(specText: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(specText));
  return `diagram:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
