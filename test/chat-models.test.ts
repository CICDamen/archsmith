import { describe, expect, test } from "vitest";
import { CHAT_MODELS, chatModelList, DEFAULT_MODEL } from "../src/cli/chat-models.js";

describe("chat model list", () => {
  test("offers the four models and starts on Opus 5.6 by default", () => {
    const { models, initial } = chatModelList(undefined);
    expect(models.map((m) => m.id)).toEqual(["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2"]);
    expect(initial).toBe(DEFAULT_MODEL);
  });

  test("a listed ARCHSMITH_MODEL picks the starting model without adding an entry", () => {
    const { models, initial } = chatModelList("claude-haiku-5-5");
    expect(initial).toBe("claude-haiku-5-5");
    expect(models).toHaveLength(CHAT_MODELS.length);
  });

  test("an ARCHSMITH_MODEL outside the list is added under its id", () => {
    const { models, initial } = chatModelList("claude-opus-5-5");
    expect(initial).toBe("claude-opus-5-5");
    expect(models.at(-1)).toMatchObject({ id: "claude-opus-5-5", name: "claude-opus-5-5", effort: "medium", fallbacks: true });
  });

  test("Haiku has no fallbacks and Fable runs at high effort", () => {
    expect(CHAT_MODELS.find((m) => m.id === "claude-haiku-5-5")?.fallbacks).toBe(false);
    expect(CHAT_MODELS.find((m) => m.id === "claude-fable-5-2")?.effort).toBe("high");
  });
});
