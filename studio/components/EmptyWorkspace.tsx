import { NewDiagramForm } from "./DiagramMenu.js";

/** The page for a workspace with no diagrams yet. */
export function EmptyWorkspace({ onCreate }: { onCreate(name: string): Promise<string | null> }) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 bg-white px-4">
        <span className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
          <img src="/icons/logo.svg" alt="" className="size-6" />
          archsmith
        </span>
      </header>
      <main className="flex flex-1 items-center justify-center bg-paper p-4">
        <section className="w-[min(24rem,100%)] rounded-lg border border-rule bg-white p-5 shadow-sm">
          <h1 className="text-base font-medium">Create your first diagram</h1>
          <p className="mt-1 mb-4 text-sm text-graphite">This workspace has no diagrams yet. Give the first one a name; it starts from a short example.</p>
          <NewDiagramForm onCreate={onCreate} />
        </section>
      </main>
    </div>
  );
}
