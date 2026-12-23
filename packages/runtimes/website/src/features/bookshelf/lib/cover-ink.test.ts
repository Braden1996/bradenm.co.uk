import { describe, expect, test } from "bun:test";

import { inkFromPixels } from "./cover-ink";

const cover = (...areas: [count: number, red: number, green: number, blue: number][]) =>
  new Uint8Array(areas.flatMap(([count, ...pixel]) => Array.from({ length: count }, () => pixel).flat()));
const hueOf = (ink: string) => Number(/ (\d+)\)$/.exec(ink)?.[1]);

describe("cover ink", () => {
  test("takes the hue a cover is remembered by, not the paper around it", () => {
    expect(hueOf(inkFromPixels(cover([900, 255, 255, 255], [100, 220, 30, 30])))).toBeCloseTo(27, -1);
    expect(hueOf(inkFromPixels(cover([800, 20, 20, 20], [200, 30, 90, 220])))).toBeCloseTo(262, -1);
  });
  test("writes colourless covers in the site's own ink", () => {
    expect(inkFromPixels(cover([500, 250, 250, 250], [500, 15, 15, 15]))).toBe("oklch(0.43 0.05 245)");
  });
  test("keeps every ink equally dark", () => {
    for (const pixel of [
      [255, 230, 0],
      [0, 255, 90],
      [255, 120, 180],
    ] as const)
      expect(inkFromPixels(cover([100, ...pixel]))).toMatch(/^oklch\(0\.43 0\.(0[6-9]|1[0-2]?)\d* \d+\)$/);
  });
});
