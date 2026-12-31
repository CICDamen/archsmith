import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ChatModel } from "../src/cli/chat.js";

export type Step = { text?: string; tool?: { name: string; input: unknown } } | { throw: unknown } | { waitForAbort: true } | { returnOnAbort: true };

/** A scripted model: runs each step in order, calling the real tools like the SDK runner would. */
export class FakeModel implements ChatModel {
  seen: BetaMessageParam[][] = [];
  /** The model id of every turn, in order. */
  models: string[] = [];
  /** The lessons every turn was given, in order. */
  lessons: string[] = [];
  constructor(private readonly turns: Step[][]) {}

  async runTurn({ model, lessons, history, tools, signal, onText, append }: Parameters<ChatModel["runTurn"]>[0]) {
    this.seen.push([...history]);
    this.models.push(model.id);
    this.lessons.push(lessons);
    const steps = this.turns.shift() ?? [];
    let n = 0;
    for (const step of steps) {
      if ("throw" in step) throw step.throw;
      if ("waitForAbort" in step) {
        await aborted(signal);
        throw new Anthropic.APIUserAbortError();
      }
      if ("returnOnAbort" in step) {
        await aborted(signal);
        return { stopReason: "end_turn" };
      }
      if (step.text) onText(step.text);
      if (step.tool) {
        const id = `tool_${n++}`;
        append({ role: "assistant", content: [{ type: "tool_use", id, name: step.tool.name, input: step.tool.input }] });
        const tool = tools.find((t) => t.name === step.tool!.name)!;
        const result = String(await tool.run(step.tool.input as never));
        append({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result }] });
      } else {
        append({ role: "assistant", content: [{ type: "text", text: step.text ?? "" }] });
      }
    }
    return { stopReason: "end_turn" };
  }
}

/** Resolve once the signal aborts, at once when it already has. */
function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
}
