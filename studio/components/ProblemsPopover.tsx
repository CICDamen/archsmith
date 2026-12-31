import { CircleCheck, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatDiagnostic, type Diagnostic } from "../../src/index.js";
import { isInSpec } from "../codemirror.js";

interface Props {
  specPath: string;
  diagnostics: readonly Diagnostic[];
  onOpenAt(line: number, column?: number): void;
}

export function ProblemsPopover({ specPath, diagnostics, onOpenAt }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const count = diagnostics.length;

  useEffect(() => {
    if (count === 0) setOpen(false);
  }, [count]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);

  if (count === 0) {
    return (
      <span className="flex h-8 items-center gap-1.5 px-1 text-sm text-graphite sm:px-2" title="No problems">
        <CircleCheck className="size-4" aria-hidden="true" />
        <span className="max-sm:sr-only">No problems</span>
      </span>
    );
  }
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex h-8 items-center gap-1.5 rounded-md bg-amber-soft px-2 text-sm sm:px-2.5 text-amber hover:brightness-95 focus-visible:outline-2 focus-visible:outline-cobalt"
      >
        <TriangleAlert className="size-4" aria-hidden="true" />
        <span className="sm:hidden" aria-hidden="true">
          {count}
        </span>
        <span className="max-sm:sr-only">{count === 1 ? "1 problem" : `${count} problems`}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-30 w-[min(32rem,90vw)] rounded-lg border border-rule bg-white p-1.5 shadow-lg">
          <ul className="max-h-80 overflow-auto">
            {diagnostics.map((d, i) => {
              const goes = isInSpec(d, specPath);
              return (
                <li key={i}>
                  <button
                    type="button"
                    disabled={!goes}
                    onClick={() => {
                      setOpen(false);
                      onOpenAt(d.line!, d.column);
                    }}
                    className="w-full rounded-md px-2.5 py-2 text-left font-mono text-xs leading-relaxed text-ink enabled:hover:bg-paper disabled:cursor-default"
                    title={goes ? "Show this line in the spec" : undefined}
                  >
                    {formatDiagnostic(d)}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
