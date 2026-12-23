import { describe, expect, test } from "bun:test";

import { paperWashAccents, paperWashTints } from "./accents";
import { type PaintedDabSheetSpec, pigmentBetween, renderPaintedDabs } from "./dab";

const spec: PaintedDabSheetSpec = {
  alpha: 0.9,
  cellHeight: 54,
  cellWidth: 120,
  dabs: [11, 23, 47].map((seed) => ({
    length: 70,
    pigments: [paperWashAccents.green, paperWashTints.clay],
    seed,
    thickness: 24,
  })),
  load: 1.4,
};
const sheet = renderPaintedDabs(spec);

/** Texels with paint in one column of one cell. */
function depth(cell: number, x: number) {
  let painted = 0;
  for (let y = 0; y < sheet.height; y += 1) {
    if ((sheet.pixels[(y * sheet.width + cell * spec.cellWidth + x) * 4 + 3] ?? 0) > 40) painted += 1;
  }
  return painted;
}

describe("renderPaintedDabs", () => {
  test("lays one dab in each cell, clear of its neighbours", () => {
    expect([sheet.width, sheet.height]).toEqual([360, 54]);
    for (let cell = 0; cell < spec.dabs.length; cell += 1) {
      expect(depth(cell, 0)).toBe(0);
      expect(depth(cell, spec.cellWidth - 1)).toBe(0);
      expect(depth(cell, spec.cellWidth / 2)).toBeGreaterThan(8);
    }
  });

  test("lands round and lifts to a point, so each dab points right", () => {
    for (let cell = 0; cell < spec.dabs.length; cell += 1) {
      expect(depth(cell, 25 + 12)).toBeGreaterThan(2 * depth(cell, 25 + 62));
    }
  });

  test("bakes the same dabs every time", () => {
    expect(renderPaintedDabs(spec).pixels).toEqual(sheet.pixels);
  });
});

test("pigmentBetween keeps the pigments themselves at either end", () => {
  const { green, blue } = paperWashAccents;
  expect(pigmentBetween(green, blue, -0.1)).toBe(green.toLowerCase());
  expect(pigmentBetween(green, blue, 1.1)).toBe(blue.toLowerCase());
  expect(pigmentBetween(green, blue, 0.5)).toMatch(/^#[0-9a-f]{6}$/);
});
