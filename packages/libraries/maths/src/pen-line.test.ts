import { describe, expect, test } from "bun:test";

import { evenPoints, nibOutline, pathThrough, sampleCurve, seededRandom } from "./pen-line";

const from = { x: 0, y: 0 };
const to = { x: 100, y: 40 };
const curve = sampleCurve(from, { x: 60, y: 0 }, { x: 100, y: -20 }, to);

describe("pen lines", () => {
  test("give one name the same run of numbers every time", () => {
    const run = (name: string) => {
      const random = seededRandom(name);
      return [random(), random(), random()].join();
    };
    expect(run("Dune")).toBe(run("Dune"));
    expect(new Set(["Dune", "Emma", "Ulysses", "Sapiens"].map(run)).size).toBe(4);
  });

  test("space points evenly and keep both ends", () => {
    const points = evenPoints(curve, 2);
    expect(points[0]).toEqual(from);
    expect(points.at(-1)).toEqual(to);
    for (const [index, point] of points.slice(1, -1).entries()) {
      const before = points[index];
      if (!before) throw new Error("Every point after the first has one before it");
      expect(Math.hypot(point.x - before.x, point.y - before.y)).toBeLessThanOrEqual(2 + 1e-6);
      expect(Math.hypot(point.x - before.x, point.y - before.y)).toBeGreaterThan(1.8);
    }
  });

  test("survive a line with no length", () => {
    expect(evenPoints([])).toEqual([]);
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
