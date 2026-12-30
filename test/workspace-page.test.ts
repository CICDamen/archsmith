import { describe, expect, test } from "vitest";
import { diagramAddress, requestedDiagram, startDiagram, type DiagramList } from "../studio/workspace.js";

const list: DiagramList = {
  mode: "workspace",
  diagrams: [
    { name: "data.arch.yaml", title: "Data", mtime: 2 },
    { name: "checkout.arch.yaml", title: "Checkout", mtime: 1 },
  ],
};

describe("picking the diagram a page load opens", () => {
  test("opens the diagram the address names", () => {
    expect(startDiagram("checkout.arch.yaml", list)).toEqual({ kind: "open", name: "checkout.arch.yaml" });
  });

  test("without a name, or with one that's gone, moves to the newest diagram", () => {
    expect(startDiagram(undefined, list)).toEqual({ kind: "redirect", name: "data.arch.yaml" });
    expect(startDiagram("deleted.arch.yaml", list)).toEqual({ kind: "redirect", name: "data.arch.yaml" });
  });

  test("an empty workspace shows the empty view", () => {
    expect(startDiagram(undefined, { mode: "workspace", diagrams: [] })).toEqual({ kind: "empty" });
    expect(startDiagram("x.arch.yaml", { mode: "workspace", diagrams: [] })).toEqual({ kind: "empty" });
  });
});

describe("addresses", () => {
  test.each(["checkout.arch.yaml", "Q3 plan.arch.yaml", "a&b=c.arch.yaml", "ünïcode.arch.yaml"])("%s round-trips", (name) => {
    const address = diagramAddress(name);
    expect(address.startsWith("/?d=")).toBe(true);
    expect(requestedDiagram(new URL(address, "http://127.0.0.1:4321").search)).toBe(name);
  });

  test("no d, or an empty one, names nothing", () => {
    expect(requestedDiagram("")).toBeUndefined();
    expect(requestedDiagram("?d=")).toBeUndefined();
    expect(requestedDiagram("?x=1")).toBeUndefined();
  });
});
