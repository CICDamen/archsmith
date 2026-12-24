// Golden files: each example spec is rendered and compared byte-for-byte with
// its committed .drawio file. After an intended change, refresh them with
// `npm run test:update-golden` and review the diff.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { render } from "../src/index.js";

const EXAMPLES = join(import.meta.dirname, "../examples");
const UPDATE = process.env.UPDATE_GOLDEN === "1";
const specs = readdirSync(EXAMPLES).filter((f) => f.endsWith(".arch.yaml")).sort();

describe("golden drawings", () => {
  test("there are examples", () => {
    expect(specs.length).toBeGreaterThanOrEqual(3);
  });

  test.each(specs)("%s", async (file) => {
    const specPath = join(EXAMPLES, file);
    const goldenPath = join(EXAMPLES, file.replace(/\.arch\.yaml$/, ".drawio"));
    const actual = await render(readFileSync(specPath, "utf8"), { sourceName: specPath });
    if (UPDATE) writeFileSync(goldenPath, actual);
    const golden = readFileSync(goldenPath, "utf8");
    expect(actual === golden, `${file} differs from its golden file; run npm run test:update-golden if intended`).toBe(true);
  });
});
