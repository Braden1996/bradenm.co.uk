import { expect, test } from "bun:test";

import { HALF_PIXELS, HALF_WIDTH, PIXELS, PLACE_STEPS, WIDTH } from "./frame";
import { DOT_BYTES, growDots } from "./grow-dots";
import { emptySheet } from "./story-sheet";

/** A square figure, dark on its left half and light on its right. */
function squareFigure() {
  const sheet = emptySheet();
  sheet.shapes.body = Uint8Array.from({ length: HALF_PIXELS }, (_, at) => {
    const x = at % HALF_WIDTH;
    const y = Math.floor(at / HALF_WIDTH);
    return x >= 200 && x < 300 && y >= 100 && y < 200 ? 1 : 0;
  });
  const body = Uint8Array.from({ length: PIXELS }, (_, at) => (at % WIDTH < 500 ? 220 : 40));
  return { body, sheet };
}

test("dots gather where the ink is dark and stay inside the figure", () => {
  const { body, sheet } = squareFigure();
  const { counts, dots } = growDots({ body }, sheet);
  const [bodyDots, ...others] = counts;
  expect(others).toEqual([0, 0, 0]);
  expect(dots.length).toBe(bodyDots * DOT_BYTES);
  const records = new DataView(dots.buffer);
  let dark = 0;
  for (let dot = 0; dot < bodyDots; dot += 1) {
    const x = records.getUint16(dot * DOT_BYTES, true) / PLACE_STEPS;
    const y = records.getUint16(dot * DOT_BYTES + 2, true) / PLACE_STEPS;
    if (x < 398 || x > 602 || y < 198 || y > 402) throw new Error(`A dot strayed to ${x}, ${y}`);
    if (x < 500) dark += 1;
  }
  expect(dark).toBeGreaterThan((bodyDots - dark) * 1.2);
});

test("the same picture always grows the same dots", () => {
  const { body, sheet } = squareFigure();
  expect(growDots({ body }, sheet).dots).toEqual(growDots({ body }, sheet).dots);
});
