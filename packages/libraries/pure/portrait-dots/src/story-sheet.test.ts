import { expect, test } from "bun:test";

import { HALF_PIXELS, HALF_WIDTH } from "./frame";
import { emptySheet, MOTION_FIELDS, readSheet, writeSheet } from "./story-sheet";

test("a sheet reads back exactly as it was written, and an outline costs next to nothing", () => {
  const sheet = emptySheet();
  sheet.motion = Int16Array.from({ length: MOTION_FIELDS * 12 }, (_, index) => Math.round(Math.sin(index) * 900));
  sheet.shapes.body = Uint8Array.from({ length: HALF_PIXELS }, (_, at) =>
    Math.hypot((at % HALF_WIDTH) - 300, Math.floor(at / HALF_WIDTH) - 200) < 120 ? 1 : 0,
  );
  sheet.spoon = {
    x: Uint16Array.of(400, 405, 1200),
    y: Uint16Array.of(800, 803, 800),
    turn: Uint8Array.of(0, 8, 3),
    tone: Uint8Array.of(31, 0, 12),
  };
  const bytes = writeSheet(sheet);
  expect(readSheet(bytes)).toEqual(sheet);
  expect(bytes.length).toBeLessThan(1500);
});
