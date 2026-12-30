import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChatModelOption } from "../chat-controller.js";

interface Props {
  models: readonly ChatModelOption[];
  current: string;
  disabled: boolean;
  onSelect(id: string): void;
}

/** The chat's model picker: the current model's name, opening a list of models with a note on each. */
export function ModelMenu({ models, current, disabled, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const selected = models.find((m) => m.id === current);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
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

  if (!selected) return null;
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Model: ${selected.name}`}
        className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-graphite hover:bg-paper disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-cobalt"
      >
        {selected.name}
        <ChevronDown className="size-3.5" aria-hidden="true" />
      </button>
      {open && (
        <ul
          role="listbox"
          aria-label="Model"
          className="absolute right-0 top-8 z-30 w-72 rounded-lg border border-rule bg-white p-1.5 shadow-lg"
        >
          {models.map((m) => (
            <li key={m.id} role="option" aria-selected={m.id === current}>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onSelect(m.id);
                }}
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-paper"
              >
                <Check className={`mt-0.5 size-3.5 shrink-0 ${m.id === current ? "text-cobalt" : "invisible"}`} aria-hidden="true" />
                <span className="flex flex-col">
                  <span className="text-sm text-ink">{m.name}</span>
                  <span className="text-xs text-graphite">{m.note}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
