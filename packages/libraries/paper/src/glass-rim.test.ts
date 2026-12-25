import { describe, expect, test } from "bun:test";

import { renderGlassRim } from "./glass-rim";

const shape = { width: 120, height: 60, radius: 20 };

describe("renderGlassRim", () => {
  const rim = renderGlassRim({ ...shape, scale: 1, seed: 3 });
  const alpha = (x: number, y: number) => rim.pixels[(y * rim.width + x) * 4 + 3] ?? 0;

  test("paints the edge, leaving the pane clear and nothing outside it", () => {
    expect(alpha(0, 0)).toBe(0);
    expect(alpha(60, 30)).toBe(0);
    let edge = 0;
    for (let x = 20; x < 100; x += 1) edge += alpha(x, 58);
    expect(edge / 80).toBeGreaterThan(90);
  });

  test("bakes the same paint every time", () => {
    expect(renderGlassRim({ ...shape, scale: 1, seed: 3 }).pixels).toEqual(rim.pixels);
  });
});
