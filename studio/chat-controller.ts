// The chat panel's state and the event stream of a turn, kept free of the DOM so it can be tested in Node.

export type ChatErrorKind = "auth" | "rate_limit" | "network" | "refusal" | "step_limit" | "stopped" | "model_unavailable" | "other";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  /** Labels of the tools the assistant used, in order. */
  tools: string[];
  /** The id of the model that wrote an assistant reply. */
  model?: string;
  error?: { kind: ChatErrorKind; message: string };
  /** Identifies a finished turn on the server, so its reply can be rated. */
  turnId?: string;
  /** The rating saved for the turn. */
  rating?: "good" | "bad";
}

/** A model the chat can run on, as the menu shows it. */
export interface ChatModelOption {
  id: string;
  name: string;
  note: string;
}

/** What the server holds about the chat. */
export interface ChatSnapshot {
  messages: ChatMessage[];
  running: boolean;
  models: ChatModelOption[];
  currentModel: string;
}

export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; label: string }
  | { type: "spec"; text: string }
  | { type: "done"; stopReason: string; turnId?: string }
  | { type: "error"; kind: ChatErrorKind; message: string; turnId?: string };

export interface ChatState {
  messages: ChatMessage[];
  running: boolean;
  /** Whether the user asked to stop the running turn. */
  stopping: boolean;
  models: ChatModelOption[];
  /** The id of the model the next turn runs on; empty until the server answers. */
  model: string;
}

export interface ChatDeps {
  /** Starts a turn and yields the response body in chunks. Throws `TurnRejected` when the server refuses it. */
  sendTurn(message: string, specText: string, model: string | undefined): Promise<AsyncIterable<string>>;
  stop(): Promise<void>;
  load(): Promise<ChatSnapshot>;
  /** Saves the model choice on the server, so it survives a reload. */
  setModel(model: string): Promise<void>;
  reset(): Promise<void>;
  /** The editor text a new turn starts from. */
  getSpecText(): string;
  /** A turn starts; `turn` identifies it, so its edits can be grouped into one undo step. */
  onTurnStart(turn: number): void;
  /** The turn changed the spec. */
  onSpec(text: string, turn: number): void;
  onTurnEnd(turn: number): void;
  onChange(state: Readonly<ChatState>): void;
}

/** The server refused to start a turn, e.g. with 409 because one is already running. */
export class TurnRejected extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "TurnRejected";
  }
}

/** Splits a server-sent event stream into events, across chunk boundaries. */
export class EventStreamParser {
  private buffer = "";

  push(chunk: string): ChatEvent[] {
    this.buffer += chunk.replace(/\r\n?/g, "\n");
    const events: ChatEvent[] = [];
    let end: number;
    while ((end = this.buffer.indexOf("\n\n")) >= 0) {
      const block = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(line.startsWith("data: ") ? 6 : 5))
        .join("\n");
      if (!data) continue;
      try {
        events.push(JSON.parse(data) as ChatEvent);
      } catch {
        // A malformed event is skipped rather than ending the turn.
      }
    }
    return events;
  }
}

export class ChatController {
  private turn = 0;
  readonly state: ChatState = { messages: [], running: false, stopping: false, models: [], model: "" };

  constructor(private readonly deps: ChatDeps) {}

  /** Shows the conversation the server holds, e.g. after a page reload. */
  async restore(): Promise<void> {
    const { messages, models, currentModel } = await this.deps.load();
    this.state.models = models;
    if (this.state.running) return this.emit();
    this.state.messages = messages;
    this.state.model = currentModel;
    this.emit();
  }

  /** Picks the model for the next turns. Ignored while a turn runs. */
  async selectModel(id: string): Promise<void> {
    if (this.state.running || id === this.state.model || !this.state.models.some((m) => m.id === id)) return;
    const previous = this.state.model;
    this.state.model = id;
    this.emit();
    try {
      await this.deps.setModel(id);
    } catch {
      this.state.model = previous;
      this.emit();
    }
  }

  async send(message: string): Promise<void> {
    const text = message.trim();
    if (this.state.running || text === "") return;
    const turn = ++this.turn;
    const model = this.state.model || undefined;
    const reply: ChatMessage = { role: "assistant", text: "", tools: [], model };
    this.state.messages = [...this.state.messages, { role: "user", text, tools: [] }, reply];
    this.state.running = true;
    this.state.stopping = false;
    this.deps.onTurnStart(turn);
    this.emit();

    const update = (change: (m: ChatMessage) => void) => {
      change(reply);
      // A new array, so views that compare by identity redraw.
      this.state.messages = [...this.state.messages];
      this.emit();
    };
    let finished = false;
    try {
      const parser = new EventStreamParser();
      for await (const chunk of await this.deps.sendTurn(text, this.deps.getSpecText(), model)) {
        for (const event of parser.push(chunk)) {
          if (event.type === "text") update((m) => (m.text += event.text));
          else if (event.type === "tool") update((m) => m.tools.push(event.label));
          else if (event.type === "spec") this.deps.onSpec(event.text, turn);
          else if (event.type === "error") {
            finished = true;
            update((m) => {
              m.error = { kind: event.kind, message: event.message };
              if (event.turnId) m.turnId = event.turnId;
            });
          } else if (event.type === "done") {
            finished = true;
            if (event.turnId) update((m) => (m.turnId = event.turnId));
          }
        }
      }
      if (!finished) update((m) => (m.error = { kind: "network", message: "The connection to the studio ended before the reply finished." }));
    } catch (e) {
      const message =
        e instanceof TurnRejected
          ? e.message
          : `Lost the connection to the studio: ${(e as Error).message}. Is archsmith studio still running?`;
      update((m) => (m.error = { kind: e instanceof TurnRejected ? "other" : "network", message }));
    } finally {
      this.state.running = false;
      this.state.stopping = false;
      this.deps.onTurnEnd(turn);
      this.emit();
    }
  }

  async stop(): Promise<void> {
    if (!this.state.running || this.state.stopping) return;
    this.state.stopping = true;
    this.emit();
    await this.deps.stop();
  }

  /** Starts an empty conversation; the spec is left as it is. */
  async newChat(): Promise<void> {
    if (this.state.running) return;
    await this.deps.reset();
    this.state.messages = [];
    this.emit();
  }

  private emit(): void {
    this.deps.onChange(this.state);
  }
}
