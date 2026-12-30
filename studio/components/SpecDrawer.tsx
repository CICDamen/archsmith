import { Lock, X } from "lucide-react";
import { useCodeMirror, type SpecEditor } from "../codemirror.js";

interface Props {
  open: boolean;
  editor: SpecEditor;
  specPath: string;
  locked: boolean;
  onClose(): void;
}

/** The YAML editor, sliding over the canvas. It stays mounted so chat edits reach it while closed. */
export function SpecDrawer({ open, editor, specPath, locked, onClose }: Props) {
  const ref = useCodeMirror(editor);
  return (
    <aside
      aria-label="Spec editor"
      aria-hidden={!open}
      inert={!open}
      className={`absolute inset-y-0 left-0 z-20 flex w-[min(36rem,100%)] flex-col border-r border-rule bg-white shadow-xl transition-transform duration-200 motion-reduce:transition-none ${
        open ? "translate-x-0" : "-translate-x-full"
      }`}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-rule px-3">
        <span className="text-sm font-medium">Spec</span>
        <span className="min-w-0 truncate text-xs text-graphite">{specPath}</span>
        <button type="button" onClick={onClose} className="ml-auto rounded p-1 text-graphite hover:bg-paper" aria-label="Close the spec">
          <X className="size-4" />
        </button>
      </div>
      {locked && (
        <div className="flex items-center gap-2 bg-cobalt-soft px-3 py-1.5 text-xs text-cobalt">
          <Lock className="size-3.5" aria-hidden="true" />
          Claude is editing. You can type again when the turn ends.
        </div>
      )}
      <div ref={ref} className="min-h-0 flex-1" />
    </aside>
  );
}
