import { describe, expect, test } from "bun:test";

import { COLUMNS, matchPair, prepare, ROWS } from "./dot-matching";

const WIDTH = 1200;
const HEIGHT = 800;
const CELLS = COLUMNS * ROWS;
const support = new Uint8Array(WIDTH * HEIGHT);

/** A smooth blotchy square that sits `shift` pixels right of its first place, over plain paper. */
function frame(shift: number) {
  const rgb = new Uint8Array(WIDTH * HEIGHT * 3).fill(230);
  const matte = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 250; y < 550; y++)
    for (let x = 450 + shift; x < 750 + shift; x++) {
      const at = y * WIDTH + x;
      const u = x - shift;
      const tone = 120 + 45 * Math.sin(u / 17) * Math.cos(y / 13) + 35 * Math.sin((u + y) / 29);
      rgb.fill(tone, at * 3, at * 3 + 3);
      matte[at] = 255;
    }
  return prepare({ rgb, matte }, support);
}

const still = frame(0);

/** The cell each dot goes to, or -1 when it fades out. */
const targets = (codes: Uint32Array) => Array.from(codes, (code) => (code % 131_072) - 1);

describe("dot matching", () => {
  test("leaves every dot where it is when nothing moves", () => {
    const { codes, report } = matchPair(still, still, 0);
    expect(targets(codes)).toEqual(Array.from({ length: CELLS }, (_, id) => id));
    expect(report.movingDots).toBe(0);
    expect(report.transport).toBe(true);
  });

  test("carries dots along with what they print, each to a place of its own", () => {
    // Four cells: a cell covers 3.6 / 1.03 pixels of the photograph.
    const { codes, report } = matchPair(still, frame(14), 0);
    const found = targets(codes);
    const matched = found.filter((target) => target >= 0);
    expect(new Set(matched).size).toBe(matched.length);
    expect(report.visibleMatchedFraction).toBeGreaterThan(0.95);
    // A dot in the middle of the square.
    const middle = 103 * COLUMNS + 205;
    expect(found[middle]).toBe(middle + 4);
  });
});
