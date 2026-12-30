/** A model the chat can run on, with the request settings that suit it. */
export interface ChatModelInfo {
  id: string;
  name: string;
  note: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  /** Whether the API backend may ask for server-side refusal fallbacks; Haiku has none. */
  fallbacks: boolean;
}

export const DEFAULT_MODEL = "claude-opus-5-6";

export const CHAT_MODELS: readonly ChatModelInfo[] = [
  { id: "claude-opus-5-6", name: "Claude Opus 5.6", note: "Best for most edits.", effort: "medium", fallbacks: true },
  { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", note: "Cheaper and faster for routine changes.", effort: "medium", fallbacks: true },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", note: "Cheapest, for quick tweaks like renames.", effort: "medium", fallbacks: false },
  {
    id: "claude-fable-5-2",
    name: "Claude Fable 5.2",
    note: "Most capable, for big restructurings. About twice the price of Opus.",
    effort: "high",
    fallbacks: true,
  },
];

/**
 * The models the studio offers. `envModel` (ARCHSMITH_MODEL) picks the starting one;
 * a value outside the list is added under its own id, with Opus's settings.
 */
export function chatModelList(envModel?: string): { models: ChatModelInfo[]; initial: string } {
  const models = [...CHAT_MODELS];
  const initial = envModel?.trim() || DEFAULT_MODEL;
  if (!models.some((m) => m.id === initial)) {
    models.push({ id: initial, name: initial, note: "Set with ARCHSMITH_MODEL.", effort: "medium", fallbacks: true });
  }
  return { models, initial };
}
