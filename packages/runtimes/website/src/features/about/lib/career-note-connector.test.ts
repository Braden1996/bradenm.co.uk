import { describe, expect, test } from "bun:test";

import { createCareerNoteConnector } from "./career-note-connector";
import { ARROW_CELLS, TRAIL_CELLS } from "./career-note-dabs";

type CareerNoteConnectorInput = Parameters<typeof createCareerNoteConnector>[0];

/** A name with more words after it on its row, and another row beneath. */
const right: CareerNoteConnectorInput = {
  placement: "right",
  noteRect: { left: 1100, top: 400, width: 220, height: 350 },
  heading: { x: 1100, y: 432 },
  headingRects: [{ left: 1190, top: 405, width: 60, height: 20 }],
  triggerRect: { left: 840, top: 455, width: 70, height: 26 },
  underlineY: 478,
  letterSize: 16.8,
  columnLeft: 350,
  columnRight: 1010,
  textRects: [
    { left: 920, top: 459, width: 90, height: 24 },
    { left: 800, top: 497, width: 210, height: 26 },
  ],
};

/** The same name with nothing after it. */
const exposed: CareerNoteConnectorInput = {
  ...right,
  textRects: [
    { left: 350, top: 459, width: 480, height: 24 },
    { left: 800, top: 497, width: 210, height: 26 },
  ],
};

function flip<T extends { left: number; width: number }>(rect: T): T {
  return { ...rect, left: -rect.left - rect.width };
}

function reflect(input: CareerNoteConnectorInput): CareerNoteConnectorInput {
  return {
    ...input,
    placement: input.placement === "right" ? "left" : "right",
    noteRect: flip(input.noteRect),
    heading: { ...input.heading, x: -input.heading.x },
    headingRects: input.headingRects.map(flip),
    triggerRect: flip(input.triggerRect),
    columnLeft: -input.columnRight,
    columnRight: -input.columnLeft,
    textRects: input.textRects.map(flip),
  };
}

function elementAt<T>(items: readonly T[], index: number): T {
  const item = items.at(index);
  if (item === undefined) throw new Error(`Missing item at ${index}`);
  return item;
}

const turnBetween = (from: number, to: number) => Math.abs(Math.atan2(Math.sin(to - from), Math.cos(to - from)));

describe("createCareerNoteConnector", () => {
  test("runs from beside the word to just short of the note's painted heading", () => {
    for (const input of [right, exposed]) {
      const { trail, tip } = createCareerNoteConnector(input);
      expect(tip).toEqual({ x: 1095, y: 432 });
      expect(elementAt(trail, 0).x).toBeCloseTo(916, 0);
      expect(elementAt(trail, -1).x).toBeLessThan(tip.x - 12);
      for (let index = 1; index < trail.length; index += 1) {
        expect(elementAt(trail, index).x).toBeGreaterThan(elementAt(trail, index - 1).x);
      }
    }
  });

  test("keeps one rhythm from the first dab to the last", () => {
    for (const input of [right, exposed, reflect(right), { ...right, heading: { x: 1100, y: 100 } }]) {
      const { trail } = createCareerNoteConnector(input);
      const gaps = trail
        .slice(1)
        .map((dab, index) => Math.hypot(dab.x - elementAt(trail, index).x, dab.y - elementAt(trail, index).y));
      expect(Math.min(...gaps)).toBeGreaterThan(11);
      expect(Math.max(...gaps)).toBeLessThan(17);
    }
  });

  test("points every dab along the way to the next, without a sharp corner", () => {
    for (const headingY of [40, 432, 478, 900]) {
      for (const base of [right, exposed]) {
        for (const input of [base, reflect(base)]) {
          const { trail } = createCareerNoteConnector({ ...input, heading: { ...input.heading, y: headingY } });
          for (let index = 1; index < trail.length; index += 1) {
            const from = elementAt(trail, index - 1);
            const to = elementAt(trail, index);
            const travel = Math.atan2(to.y - from.y, to.x - from.x);
            expect(turnBetween(from.angle, travel)).toBeLessThan(0.75);
            expect(turnBetween(from.angle, to.angle)).toBeLessThan(1.2);
          }
        }
      }
    }
  });

  test("passes through the whitespace below its row when other words are in the way", () => {
    for (const input of [right, reflect(right)]) {
      const { trail } = createCareerNoteConnector(input);
      const neighbour = elementAt(input.textRects, 0);
      const passing = trail.filter((dab) => dab.x > neighbour.left && dab.x < neighbour.left + neighbour.width);
      expect(passing.length).toBeGreaterThan(4);
      for (const dab of passing) expect(Math.abs(dab.y - 490)).toBeLessThan(0.5);
    }
  });

  test("stays close under a last line with nothing beneath it", () => {
    const { trail } = createCareerNoteConnector({ ...right, textRects: [elementAt(right.textRects, 0)] });
    for (const dab of trail.filter(({ x }) => x > 922 && x < 1008)) {
      expect(dab.y).toBeGreaterThan(487);
      expect(dab.y).toBeLessThan(493);
    }
  });

  test("leaves an exposed word level with its underline", () => {
    for (const input of [exposed, reflect(exposed)]) {
      const first = elementAt(createCareerNoteConnector(input).trail, 0);
      expect(Math.abs(first.y - input.underlineY)).toBeLessThan(0.5);
    }
  });

  test("clears every row it passes before turning to a note far above or below", () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({
      left: 350,
      top: 300 + index * 26,
      width: 640,
      height: 20,
    })).filter((row) => row.top + row.height < 455 || row.top > 481);
    for (const headingY of [310, 610]) {
      const { trail } = createCareerNoteConnector({ ...exposed, heading: { x: 1100, y: headingY }, textRects: rows });
      for (const dab of trail) {
        for (const row of rows) {
          expect(dab.x < row.left + row.width && dab.y > row.top && dab.y < row.top + row.height).toBe(false);
        }
      }
    }
  });

  test("stops at the note's edge when its dates stand where the trail would run", () => {
    const left: CareerNoteConnectorInput = { ...reflect(right), heading: { x: -1250, y: 432 }, headingRects: [] };
    expect(createCareerNoteConnector(left).tip.x).toBe(-1245);
    const dates = { left: -1230, top: 425, width: 60, height: 20 };
    expect(createCareerNoteConnector({ ...left, headingRects: [dates] }).tip.x).toBe(-1095);
  });

  test("paints a trail in the order the two underlines' colours meet it", () => {
    for (const input of [right, reflect(right)]) {
      const { trail, arrowhead } = createCareerNoteConnector(input);
      const cells = trail.map(({ cell }) => cell);
      const ends = input.placement === "right" ? [0, TRAIL_CELLS - 1] : [TRAIL_CELLS - 1, 0];
      expect([cells[0], cells.at(-1)]).toEqual(ends);
      const wing = ARROW_CELLS[input.placement];
      expect(arrowhead.map(({ cell }) => cell)).toEqual([wing, wing + 1]);
    }
  });

  test("opens the arrowhead behind its tip", () => {
    for (const input of [right, reflect(right)]) {
      const { arrowhead, tip } = createCareerNoteConnector(input);
      const [upper, lower] = [elementAt(arrowhead, 0), elementAt(arrowhead, 1)];
      const direction = input.placement === "right" ? 1 : -1;
      for (const wing of [upper, lower]) expect((tip.x - wing.x) * direction).toBeGreaterThan(1);
      expect((upper.y - tip.y) * (lower.y - tip.y)).toBeLessThan(0);
    }
  });

  test("uses finer dabs beside the words than in the margin, and finer still in a smaller letter", () => {
    const { trail } = createCareerNoteConnector(right);
    expect(elementAt(trail, 0).scale).toBeLessThan(elementAt(trail, -1).scale);
    const small = createCareerNoteConnector({ ...right, letterSize: 12.6 });
    expect(elementAt(small.trail, 0).scale).toBeLessThan(elementAt(trail, 0).scale);
  });

  test("keeps narrow gaps, collapsed geometry and invalid inputs finite", () => {
    const collapsed: CareerNoteConnectorInput = {
      ...right,
      noteRect: { left: 11, top: 0, width: 0, height: 0 },
      heading: { x: 11, y: 0 },
      triggerRect: { left: 0, top: 0, width: 0, height: 0 },
      underlineY: 0,
    };
    const invalid: CareerNoteConnectorInput = {
      ...collapsed,
      heading: { x: Number.NaN, y: Number.NaN },
      underlineY: Number.NaN,
      letterSize: Number.NaN,
      columnRight: Number.POSITIVE_INFINITY,
      triggerRect: { left: Number.NaN, top: Number.NaN, width: -4, height: -8 },
    };
    for (const input of [collapsed, reflect(collapsed), invalid]) {
      const { arrowhead, trail, tip } = createCareerNoteConnector(input);
      for (const { x, y, angle, scale, cell } of [...trail, ...arrowhead]) {
        for (const value of [x, y, angle, scale, cell, tip.x, tip.y]) expect(Number.isFinite(value)).toBe(true);
      }
    }
  });
});
