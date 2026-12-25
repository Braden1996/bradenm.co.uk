import { describe, expect, test } from "bun:test";

import { nibOutline, pathThrough, sampleCurve, seededRandom } from "./pen-line";

const from = { x: 0, y: 0 };
const to = { x: 100, y: 40 };
const curve = sampleCurve(from, { x: 60, y: 0 }, { x: 100, y: -20 }, to);

const run = (name: string) => {
  const random = seededRandom(name);
  return [random(), random(), random()].join();
};

describe("pen lines", () => {
  test("give one name the same run of numbers every time", () => {
    expect(run("Dune")).toBe(run("Dune"));
    expect(new Set(["Dune", "Emma", "Ulysses", "Sapiens"].map(run)).size).toBe(4);
  });

  test("run the whole way along the curve in even steps", () => {
    const outline = nibOutline(curve, () => 0, seededRandom("Dune"));
    // One edge out and the other back, so the middle of the outline is the far end.
    const edge = outline.slice(0, outline.length / 2);
    expect(Math.hypot(edge[0]?.x ?? 9, edge[0]?.y ?? 9)).toBeLessThan(0.5);
    expect(Math.hypot((edge.at(-1)?.x ?? 0) - to.x, (edge.at(-1)?.y ?? 0) - to.y)).toBeLessThan(0.5);
    for (const [index, point] of edge.slice(1, -1).entries()) {
      const before = edge[index];
      if (!before) throw new Error("Every point after the first has one before it");
      const step = Math.hypot(point.x - before.x, point.y - before.y);
      expect(step).toBeGreaterThan(1.6);
      expect(step).toBeLessThan(2.4);
    }
  });

  test("survive a line with no length", () => {
    expect(pathThrough(nibOutline([], () => 3, seededRandom("dot")))).toBe("");
    const outline = nibOutline([from, from], () => 3, seededRandom("dot"));
    expect(pathThrough(outline)).not.toMatch(/NaN|Infinity/);
  });

  test("follow the pressure of the nib", () => {
    const outline = nibOutline([from, { x: 200, y: 0 }], (t) => 6 - 4 * t, seededRandom("Dune"));
    const weight = (index: number) => Math.abs((outline[index]?.y ?? 0) - (outline.at(-1 - index)?.y ?? 0));
    expect(weight(5)).toBeGreaterThan(4);
    expect(weight(95)).toBeLessThan(3);
  });
});
