import { describe, expect, test } from "bun:test";

import { coloursFromPixels } from "./cover-colours";

const cover = (...areas: [count: number, red: number, green: number, blue: number][]) =>
  new Uint8Array(areas.flatMap(([count, ...pixel]) => Array.from({ length: count }, () => pixel).flat()));

describe("cover colours", () => {
  test("names a cover as somebody would", () => {
    for (const [name, red, green, blue] of [
      ["red", 200, 30, 35],
      ["orange", 240, 130, 30],
      ["yellow", 250, 225, 40],
      ["green", 40, 130, 70],
      ["blue", 40, 100, 200],
      ["purple", 110, 40, 150],
      ["pink", 245, 150, 180],
      ["brown", 110, 70, 40],
      ["white", 246, 240, 228],
      ["grey", 140, 140, 142],
      ["black", 18, 18, 22],
    ] as const)
      expect(coloursFromPixels(cover([100, red, green, blue])).names).toEqual([name]);
  });
  test("remembers a bright colour over the paper it is printed on, and ignores a speck", () => {
    expect(coloursFromPixels(cover([60, 250, 250, 250], [40, 40, 100, 200])).names).toEqual(["blue", "white"]);
    expect(coloursFromPixels(cover([95, 250, 250, 250], [5, 200, 30, 35])).names).toEqual(["white"]);
  });
  test("runs through the spectrum and then from paper to ink", () => {
    const positions = [
      [200, 30, 35],
      [250, 225, 40],
      [40, 130, 70],
      [40, 100, 200],
      [250, 250, 250],
      [140, 140, 140],
      [18, 18, 22],
    ].map(([red = 0, green = 0, blue = 0]) => coloursFromPixels(cover([10, red, green, blue])).position);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });
});
