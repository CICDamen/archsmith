// The studio's state and timing, kept free of the DOM so it can be tested in Node.
import type { Diagnostic, Result } from "../src/diagnostics.js";

export const MISSING_VERSION = "missing";
export const RENDER_DEBOUNCE_MS = 300;

export interface DiskSpec {
  text: string | null;
  version: string;
}

export type SaveResult = { ok: true; version: string } | { ok: false; version: string };

export interface ControllerDeps {
  render(text: string): Promise<Result<string>>;
  save(text: string, baseVersion: string): Promise<SaveResult>;
  fetchSpec(): Promise<DiskSpec>;
  onChange(state: Readonly<StudioState>): void;
  debounceMs?: number;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
}

export interface StudioState {
  /** The editor text. */
  text: string;
  /** The text last loaded from or saved to disk; null while the file doesn't exist. */
  savedText: string | null;
  /** The disk version that `savedText` corresponds to: the base for the next save. */
  diskVersion: string;
  /** Whether the editor text differs from what's on disk as far as the studio knows. */
  dirty: boolean;
  /** Set when the file changed on disk under unsaved edits, or a save hit a newer file. */
  conflict: { version: string } | null;
  /** Diagnostics from the latest render; empty when it succeeded. */
  diagnostics: Diagnostic[];
  /** The last document that rendered, shown while the spec has errors. */
  xml: string | null;
  /** The spec text `xml` was rendered from. */
  renderedText: string | null;
  saving: boolean;
  /** A save or load failure to show the user. */
  error: string | null;
  /** Whether a chat turn is running: the editor is read-only and disk changes wait. */
  turnRunning: boolean;
}

export class StudioController {
  private readonly deps: ControllerDeps;
  private readonly debounceMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private timer: unknown = null;
  private renderSeq = 0;
  private shownSeq = 0;
  // The latest disk version announced during a chat turn, applied when the turn ends.
  private heldDiskVersion: string | null = null;
  readonly state: StudioState;

  constructor(initial: DiskSpec, exampleText: string, deps: ControllerDeps) {
    this.deps = deps;
    this.debounceMs = deps.debounceMs ?? RENDER_DEBOUNCE_MS;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    const text = initial.text ?? exampleText;
    this.state = {
      text,
      savedText: initial.text,
      diskVersion: initial.version,
      dirty: text !== initial.text,
      conflict: null,
      diagnostics: [],
      xml: null,
      renderedText: null,
      saving: false,
      error: null,
      turnRunning: false,
    };
  }

  /** Renders the current text right away; returns when the render has been applied or dropped. */
  async renderNow(): Promise<void> {
    this.cancelTimer();
    const seq = ++this.renderSeq;
    const text = this.state.text;
    const res = await this.deps.render(text);
    // A slower, older render must not replace a newer result already shown.
    if (seq < this.shownSeq) return;
    this.shownSeq = seq;
    if (res.ok) {
      this.state.xml = res.value;
      this.state.renderedText = text;
      this.state.diagnostics = [];
    } else {
      this.state.diagnostics = res.diagnostics;
    }
    this.emit();
  }

  /** The editor text changed: mark it dirty and render after a pause in typing. */
  edit(text: string): void {
    if (text === this.state.text) return;
    this.state.text = text;
    this.state.dirty = text !== this.state.savedText;
    this.emit();
    this.cancelTimer();
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.renderNow();
    }, this.debounceMs);
  }

  async save(): Promise<void> {
    if (this.state.saving) return;
    const text = this.state.text;
    this.state.saving = true;
    this.state.error = null;
    this.emit();
    try {
      const res = await this.deps.save(text, this.state.diskVersion);
      if (res.ok) {
        this.state.savedText = text;
        this.state.diskVersion = res.version;
        this.state.dirty = this.state.text !== text;
        this.state.conflict = null;
      } else {
        this.state.conflict = { version: res.version };
      }
    } catch (e) {
      this.state.error = `Save failed: ${(e as Error).message}`;
    } finally {
      this.state.saving = false;
      this.emit();
    }
  }

  /** A chat turn starts: its edits arrive through `edit`, and disk changes wait until it ends. */
  beginTurn(): void {
    this.state.turnRunning = true;
    this.emit();
  }

  /** The chat turn ended: apply a disk change that arrived during it. */
  async endTurn(): Promise<void> {
    this.state.turnRunning = false;
    const held = this.heldDiskVersion;
    this.heldDiskVersion = null;
    this.emit();
    if (held !== null) await this.diskChanged(held);
  }

  /** The spec file changed on disk. */
  async diskChanged(version: string): Promise<void> {
    if (this.state.turnRunning) {
      this.heldDiskVersion = version;
      return;
    }
    if (version === this.state.diskVersion) return;
    if (this.state.dirty) {
      this.state.conflict = { version };
      this.emit();
      return;
    }
    await this.reloadFromDisk();
  }

  /** Replaces the editor text with the file's current text. */
  async reloadFromDisk(): Promise<void> {
    if (this.state.turnRunning) return;
    let disk: DiskSpec;
    try {
      disk = await this.deps.fetchSpec();
    } catch (e) {
      this.state.error = `Reload failed: ${(e as Error).message}`;
      this.emit();
      return;
    }
    this.state.savedText = disk.text;
    this.state.diskVersion = disk.version;
    this.state.conflict = null;
    this.state.error = null;
    if (disk.text !== null) this.state.text = disk.text;
    this.state.dirty = this.state.text !== disk.text;
    this.emit();
    await this.renderNow();
  }

  /** Keeps the editor text and takes the disk's version as the base, so the next save overwrites. */
  keepMine(): void {
    if (!this.state.conflict) return;
    this.state.diskVersion = this.state.conflict.version;
    this.state.conflict = null;
    this.state.dirty = true;
    this.emit();
  }

  dispose(): void {
    this.cancelTimer();
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private emit(): void {
    this.deps.onChange(this.state);
  }
}
