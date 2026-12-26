import { expect, test } from "bun:test";

import { at, draw } from "./grid";
import { measureFlow } from "./optical-flow";

/** A soft, uneven pattern, moved right and down. */
function pattern(right: number, down: number) {
  return draw(150, 180, (x, y) => {
    const across = x - right;
    const along = y - down;
    return Math.round(128 + 50 * Math.sin(across / 7) * Math.cos(along / 9) + 40 * Math.sin((across + 2 * along) / 13));
  });
}

test("finds how far a picture has moved", () => {
  const flow = measureFlow(pattern(0, 0), pattern(3, -2));
  // Away from the edges, where the moved picture has nothing to match.
  const middle = Array.from({ length: 60 }, (_, step) => (60 + step) * 150 + 45 + step);
  for (const pixel of middle) {
    expect(at(flow.x.data, pixel)).toBeCloseTo(3, 0);
    expect(at(flow.y.data, pixel)).toBeCloseTo(-2, 0);
  }
});
