import { expect, test } from "bun:test";

import { meetPlaces } from "./meet-places";

const WIDTH = 100;
const HEIGHT = 50;
/** Two books with bare shelf between them. */
const solid = Uint8Array.from({ length: WIDTH * HEIGHT }, (_, at) => {
  const x = at % WIDTH;
  return (x >= 10 && x < 30) || (x >= 60 && x < 90) ? 255 : 0;
});

test("every dot lands on a book, the left of the crowd on the left", () => {
  const dots = 8000;
  const { places, solidShare } = meetPlaces((dot) => dot / dots, dots, { solid, width: WIDTH, height: HEIGHT });
  expect(solidShare).toBeCloseTo(0.5);
  const sums = [0, 0];
  for (let dot = 0; dot < dots; dot += 1) {
    const x = ((places[dot * 2] ?? 0) / 65_535) * WIDTH;
    if (x < 9.99 || x > 90.01 || (x > 30.01 && x < 59.99)) throw new Error(`Dot ${dot} missed the books, at ${x}`);
    const half = dot < dots / 2 ? 0 : 1;
    sums[half] = (sums[half] ?? 0) + x;
  }
  expect(sums[0]).toBeLessThan((sums[1] ?? 0) * 0.7);
});

test("an empty shelf gives nowhere to land", () => {
  const empty = { solid: new Uint8Array(4), width: 2, height: 2 };
  expect(meetPlaces(() => 0, 3, empty)).toEqual({ places: new Uint16Array(6), solidShare: 0 });
});
