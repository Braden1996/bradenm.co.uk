import { describe, expect, test } from "bun:test";

import { rimPerimeter, rimPoint } from "./rim";

const shape = { width: 120, height: 60, radius: 20 };

describe("rimPoint", () => {
  test("walks the edge clockwise without a jump until it comes back round", () => {
    const { width, height, radius } = shape;
    const perimeter = rimPerimeter(shape);
    const quarter = (Math.PI / 2) * radius;
    const flatX = width - 2 * radius;
    const flatY = height - 2 * radius;
    let previous = -1;
    for (let step = 0; step < 400; step += 1) {
      // Half of the edge is a straight, a corner, a straight and a corner; the rest is that turned about.
      const second = step >= 200;
      const travelled = ((step % 200) / 400) * perimeter;
      let x = radius + travelled;
      let y = 0.001;
      if (travelled > flatX + quarter + flatY) {
        const angle = (travelled - flatX - quarter - flatY) / radius;
        x = width - radius + Math.cos(angle) * radius;
        y = height - radius + Math.sin(angle) * radius;
      } else if (travelled > flatX + quarter) {
        x = width - 0.001;
        y = radius + travelled - flatX - quarter;
      } else if (travelled > flatX) {
        const angle = (travelled - flatX) / radius - Math.PI / 2;
        x = width - radius + Math.cos(angle) * radius;
        y = radius + Math.sin(angle) * radius;
      }
      if (second) [x, y] = [width - x, height - y];
      const { along, depth } = rimPoint(x, y, shape);
      expect(Math.abs(depth)).toBeLessThan(0.01);
      expect(along).toBeGreaterThan(previous);
      expect(along).toBeCloseTo(step / 400, 3);
      previous = along;
    }
  });
});
