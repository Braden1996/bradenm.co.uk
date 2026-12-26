import { expect, test } from "bun:test";

import { COLUMNS, largestStretch, limitMovement, VERTICES } from "./mesh";

function move(vertices: number[], right: number) {
  const movement = new Float64Array(VERTICES * 2 * 2);
  for (const vertex of vertices) movement[vertex * 2] = right;
  return movement;
}

test("leaves a gentle movement alone", () => {
  const gentle = move([5 * COLUMNS + 5], 2);
  expect(limitMovement(gentle, 2)).toEqual([gentle, { regularized: false, maximumCorrection: 0, rmsCorrection: 0 }]);
});

test("spreads a sharp movement until no triangle is stretched too far, and keeps still points still", () => {
  const block = Array.from({ length: 25 }, (_, index) => (5 + Math.floor(index / 5)) * COLUMNS + 5 + (index % 5));
  const sharp = move(block, 8);
  const [limited, { regularized }] = limitMovement(sharp, 2);
  expect(regularized).toBe(true);
  expect(largestStretch(limited, 2)).toBeLessThan(0.35);
  expect(largestStretch(sharp, 2)).toBeGreaterThan(0.35);
  expect(limited[0]).toBe(0);
});
