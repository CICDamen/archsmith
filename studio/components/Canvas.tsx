import { useEffect } from "react";
import type { StudioState } from "../controller.js";
import { DRAWIO_URL, type DrawioEmbed } from "../drawio-embed.js";

export function Canvas({ embed, state }: { embed: DrawioEmbed; state: Readonly<StudioState> }) {
  useEffect(() => {
    if (state.xml !== null) embed.show(state.xml);
  }, [embed, state.xml]);

  const broken = state.diagnostics.length > 0;
  return (
    <div className="absolute inset-0 bg-white">
      <iframe id="preview" title="Diagram preview" src={DRAWIO_URL} className="size-full border-0" />
      {state.xml === null && (
        <div className="absolute inset-0 grid place-items-center bg-white text-sm text-graphite">
          {broken ? "The spec has problems, so there's nothing to draw yet." : "Drawing the diagram…"}
        </div>
      )}
      {state.xml !== null && broken && (
        <div className="absolute bottom-4 left-4 rounded-md bg-ink/90 px-3 py-1.5 text-xs text-white">
          Showing the last diagram that rendered. Fix the problems to update it.
        </div>
      )}
    </div>
  );
}
