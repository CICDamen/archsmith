import { describe, expect, test } from "vitest";
import { replyParts } from "../studio/reply-text.js";

describe("chat reply text", () => {
  test("splits prose and fenced code", () => {
    const text = "Snowflake is missing. Add this:\n```yaml\n- id: snowflake\n  vendor: snowflake\n```\nThen restart.";
    expect(replyParts(text)).toEqual([
      { code: false, text: "Snowflake is missing. Add this:\n" },
      { code: true, text: "- id: snowflake\n  vendor: snowflake" },
      { code: false, text: "\nThen restart." },
    ]);
  });

  test("an unclosed fence while streaming shows as code", () => {
    expect(replyParts("Add:\n```yaml\n- id: x\n")).toEqual([
      { code: false, text: "Add:\n" },
      { code: true, text: "- id: x" },
    ]);
  });

  test("plain text stays one part", () => {
    expect(replyParts("Added a cache.")).toEqual([{ code: false, text: "Added a cache." }]);
  });
});
