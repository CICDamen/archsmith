// The postMessage protocol with draw.io's embed mode (proto=json). Kept free of
// the DOM so it can be tested in Node.

export const DRAWIO_ORIGIN = "https://embed.diagrams.net";
export const DRAWIO_URL = `${DRAWIO_ORIGIN}/?embed=1&proto=json&ui=min&spin=1&noSaveBtn=1&noExitBtn=1&saveAndExit=0`;

/** The iframe's window, as far as the protocol needs it. */
export interface DrawioWindow {
  postMessage(message: string, targetOrigin: string): void;
}

export interface IncomingMessage {
  origin: string;
  data: unknown;
}

/**
 * Loads documents into an embedded draw.io. draw.io announces itself with an
 * `init` event; until then only the latest document is kept and sent on `init`.
 * Save and autosave events are ignored, so edits made in draw.io go nowhere.
 */
export class DrawioEmbed {
  private ready = false;
  private pending: string | null = null;

  constructor(private readonly target: () => DrawioWindow | null | undefined) {}

  /** Feed every `message` event of the page through here. */
  handleMessage(message: IncomingMessage): void {
    if (message.origin !== DRAWIO_ORIGIN || typeof message.data !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(message.data);
    } catch {
      return;
    }
    if ((parsed as { event?: unknown } | null)?.event !== "init") return;
    this.ready = true;
    if (this.pending !== null) this.post(this.pending);
  }

  /** Shows a document, now if draw.io is ready, otherwise as soon as it is. */
  show(xml: string): void {
    this.pending = xml;
    if (this.ready) this.post(xml);
  }

  get isReady(): boolean {
    return this.ready;
  }

  private post(xml: string): void {
    this.target()?.postMessage(JSON.stringify({ action: "load", xml, autosave: 0 }), DRAWIO_ORIGIN);
  }
}
