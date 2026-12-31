import { Check, ChevronDown, FilePlus2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { diagramAddress, type DiagramList } from "../workspace.js";

interface Props {
  /** The open diagram's file name. */
  current: string;
  list: Readonly<DiagramList>;
  /** The editor holds changes that aren't saved. */
  dirty: boolean;
  /** A chat turn runs on this diagram. */
  busy: boolean;
  go(address: string): void;
  onCreate(name: string): Promise<string | null>;
  onDelete(): Promise<string | null>;
}

type Dialog = { kind: "switch"; name: string } | { kind: "new" } | { kind: "delete" } | null;

/** The open diagram's name, opening the workspace's diagrams, New diagram… and Delete this diagram. */
export function DiagramMenu({ current, list, dirty, busy, go, onCreate, onDelete }: Props) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const box = useRef<HTMLDivElement>(null);
  const workspace = list.mode === "workspace";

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

  const pick = (name: string) => {
    setOpen(false);
    if (name === current) return;
    if (dirty) setDialog({ kind: "switch", name });
    else go(diagramAddress(name));
  };

  return (
    <div className="relative flex min-w-0" ref={box}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Diagram: ${current}`}
        className="flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-sm text-graphite hover:bg-paper focus-visible:outline-2 focus-visible:outline-cobalt"
      >
        <span className="truncate">{current}</span>
        <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" aria-label="Diagrams" className="absolute left-0 top-9 z-30 w-80 rounded-lg border border-rule bg-white p-1.5 shadow-lg">
          <ul className="max-h-[60vh] overflow-y-auto">
            {list.diagrams.map((d) => (
              <li key={d.name}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={d.name === current}
                  onClick={() => pick(d.name)}
                  className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-paper"
                >
                  <Check className={`mt-0.5 size-3.5 shrink-0 ${d.name === current ? "text-cobalt" : "invisible"}`} aria-hidden="true" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm text-ink">{d.title ?? d.name}</span>
                    {d.title && <span className="truncate text-xs text-graphite">{d.name}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {workspace && (
            <div className="mt-1 border-t border-rule pt-1">
              <MenuAction
                icon={<FilePlus2 className="size-4" aria-hidden="true" />}
                onClick={() => {
                  setOpen(false);
                  setDialog({ kind: "new" });
                }}
              >
                New diagram…
              </MenuAction>
              <MenuAction
                icon={<Trash2 className="size-4" aria-hidden="true" />}
                disabled={busy}
                onClick={() => {
                  setOpen(false);
                  setDialog({ kind: "delete" });
                }}
              >
                Delete this diagram
              </MenuAction>
            </div>
          )}
        </div>
      )}
      {dialog?.kind === "switch" && (
        <ConfirmDialog
          title={`Discard your unsaved changes to ${current}?`}
          text={`Opening ${dialog.name} loses the changes you haven't saved.`}
          confirm="Discard and open"
          onConfirm={async () => {
            go(diagramAddress(dialog.name));
            return null;
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={`Delete ${current}?`}
          text={`This deletes the file and its chat${dirty ? ", and your unsaved changes" : ""}. Its ratings stay in the feedback list.`}
          confirm="Delete"
          danger
          onConfirm={onDelete}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "new" && <NewDiagramDialog discards={dirty ? current : null} onCreate={onCreate} onClose={() => setDialog(null)} />}
    </div>
  );
}

function MenuAction({ icon, disabled, onClick, children }: { icon: ReactNode; disabled?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-ink hover:bg-paper disabled:opacity-40"
    >
      {icon}
      {children}
    </button>
  );
}

/** A modal dialog that shows itself on mount and closes on Escape. */
function Modal({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-lg border border-rule bg-white p-0 text-ink shadow-xl backdrop:bg-ink/30"
    >
      {children}
    </dialog>
  );
}

const buttonClass = "h-8 rounded-md px-3 text-sm focus-visible:outline-2 focus-visible:outline-cobalt disabled:opacity-50";

function ConfirmDialog(props: { title: string; text: string; confirm: string; danger?: boolean; onConfirm(): Promise<string | null>; onClose(): void }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal label={props.title} onClose={props.onClose}>
      <div className="flex flex-col gap-3 p-4">
        <h2 className="text-sm font-medium">{props.title}</h2>
        <p className="text-sm text-graphite">{props.text}</p>
        {error && <p className="text-sm text-amber">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" autoFocus onClick={props.onClose} className={`${buttonClass} border border-rule hover:bg-paper`}>
            Stay
          </button>
          <button
            type="button"
            disabled={working}
            onClick={async () => {
              setWorking(true);
              const reason = await props.onConfirm();
              if (reason) {
                setError(reason);
                setWorking(false);
              }
            }}
            className={`${buttonClass} text-white ${props.danger ? "bg-amber" : "bg-ink"}`}
          >
            {props.confirm}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function NewDiagramDialog({ discards, onCreate, onClose }: { discards: string | null; onCreate(name: string): Promise<string | null>; onClose(): void }) {
  return (
    <Modal label="New diagram" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <h2 className="text-sm font-medium">New diagram</h2>
        {discards && <p className="text-sm text-graphite">Creating a diagram discards your unsaved changes to {discards}.</p>}
        <NewDiagramForm onCreate={onCreate} onCancel={onClose} submit={discards ? "Discard and create" : "Create"} />
      </div>
    </Modal>
  );
}

/** A name field that creates a diagram, showing why a name is refused. */
export function NewDiagramForm({ onCreate, onCancel, submit = "Create" }: { onCreate(name: string): Promise<string | null>; onCancel?(): void; submit?: string }) {
  const [name, setName] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setWorking(true);
        setError(null);
        try {
          const reason = await onCreate(name.trim());
          if (reason) setError(reason);
        } catch (err) {
          setError((err as Error).message);
        }
        setWorking(false);
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm">
        Name
        <input
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          placeholder="Checkout flow"
          className="h-9 rounded-md border border-rule px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-cobalt"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-amber">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" onClick={onCancel} className={`${buttonClass} border border-rule hover:bg-paper`}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={working || !name.trim()} className={`${buttonClass} bg-ink text-white`}>
          {working ? "Creating…" : submit}
        </button>
      </div>
    </form>
  );
}
