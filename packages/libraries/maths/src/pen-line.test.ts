import { describe, expect, test } from "bun:test";

import { penStroke, seededRandom, traceCurves } from "./pen-line";

const straight = (t: number) => ({ x: 100 * t, y: 40 * t });
const line = (name: string) => JSON.stringify(traceCurves(penStroke(straight, seededRandom(name)), 10));

describe("pen lines", () => {
  test("draw one name the same way every time and different names differently", () => {
    expect(line("Dune")).toBe(line("Dune"));
    expect(new Set(["Dune", "Emma", "Ulysses", "Sapiens", "Educated"].map(line)).size).toBe(5);
  });

  test("keep both ends where the path had them, whatever the character", () => {
    for (let index = 0; index < 60; index += 1) {
      const stroke = penStroke(straight, seededRandom(`book-${index}`));
      for (const t of [0, 1]) {
        expect(stroke(t).x).toBeCloseTo(straight(t).x, 6);
        expect(stroke(t).y).toBeCloseTo(straight(t).y, 6);
      }
    }
  });

  test("join each curve to the next without a corner", () => {
    const curves = traceCurves(penStroke(straight, seededRandom("curl")), 12);
    for (const [index, curve] of curves.slice(0, -1).entries()) {
      const next = curves[index + 1];
      if (!next) throw new Error("Every curve but the last has a neighbour");
      const incoming = { x: curve.end.x - curve.second.x, y: curve.end.y - curve.second.y };
      const outgoing = { x: next.first.x - curve.end.x, y: next.first.y - curve.end.y };
      expect(incoming.x * outgoing.y - incoming.y * outgoing.x).toBeCloseTo(0, 6);
    }
  });
});
