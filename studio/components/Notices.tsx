import type { StudioState } from "../controller.js";

interface Props {
  specPath: string;
  state: Readonly<StudioState>;
  connected: boolean;
  onReload(): void;
  onKeep(): void;
}

/** Bars under the top bar for things that need the user's attention. */
export function Notices({ specPath, state, connected, onReload, onKeep }: Props) {
  return (
    <>
      {state.conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-3 bg-amber-soft px-4 py-2 text-sm text-ink">
          <span>
            {state.conflict.version === "missing"
              ? `${specPath} was deleted on disk while you had unsaved changes.`
              : `${specPath} changed on disk while you had unsaved changes.`}
          </span>
          <span className="ml-auto flex gap-2">
            <button type="button" onClick={onReload} className="rounded-md border border-rule bg-white px-2.5 py-1 hover:bg-paper">
              Load the file
            </button>
            <button type="button" onClick={onKeep} className="rounded-md bg-ink px-2.5 py-1 text-white hover:bg-ink/90">
              Keep my changes
            </button>
          </span>
        </div>
      )}
      {state.error && (
        <div role="alert" className="bg-danger/10 px-4 py-2 text-sm text-danger">
          {state.error}
        </div>
      )}
      {!connected && (
        <div role="alert" className="bg-danger/10 px-4 py-2 text-sm text-danger">
          Lost the connection to the studio server. Is archsmith studio still running?
        </div>
      )}
    </>
  );
}
