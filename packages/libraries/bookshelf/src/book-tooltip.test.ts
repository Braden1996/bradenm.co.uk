import { describe, expect, test } from "bun:test";

import { drawBookTooltip, placeBookTooltip } from "./book-tooltip";

const note = { width: 220, height: 64 };
const viewport = { width: 900, height: 600 };
const underline = { width: 200, y: 32 };
const clear = (book: { x: number; y: number; width: number; height: number }, label: { x: number; y: number }) =>
  label.x > book.x + book.width ||
  label.x + note.width < book.x ||
  label.y > book.y + book.height ||
  label.y + note.height < book.y;

describe("book tooltip placement", () => {
  test("keeps the label in view, off its book and to one side at every table edge", () => {
    for (const x of [0, 390, 820]) {
      for (const y of [0, 255, 540]) {
        const book = { x, y, width: 80, height: 60 };
        const label = placeBookTooltip(book, note, viewport);
        expect(label.x).toBeGreaterThanOrEqual(10);
        expect(label.y).toBeGreaterThanOrEqual(10);
        expect(label.x + note.width).toBeLessThanOrEqual(viewport.width - 10);
        expect(label.y + note.height).toBeLessThanOrEqual(viewport.height - 10);
        expect(clear(book, label)).toBe(true);
        const center = x + book.width / 2;
        expect(center < label.x || center > label.x + note.width).toBe(true);
      }
    }
  });

  test("prefers the gap its neighbours leave", () => {
    const book = { x: 400, y: 270, width: 60, height: 60 };
    const right = { x: 480, y: 100, width: 300, height: 400 };
    const left = { x: 80, y: 100, width: 300, height: 400 };
    expect(placeBookTooltip(book, note, viewport, [right]).x).toBeLessThan(book.x);
    expect(placeBookTooltip(book, note, viewport, [left]).x).toBeGreaterThan(book.x);
  });

  test("goes above or below a wide, zoomed book", () => {
    const upper = { x: 30, y: 200, width: 840, height: 80 };
    expect(clear(upper, placeBookTooltip(upper, note, viewport))).toBe(true);
    const lower = { x: 30, y: 480, width: 840, height: 80 };
    expect(placeBookTooltip(lower, note, viewport).y + note.height).toBeLessThan(lower.y);
  });
});

describe("book tooltip stroke", () => {
  const book = { x: 300, y: 200, width: 80, height: 60 };
  const right = { x: 420, y: 190, ...note };

  test("underlines the title, then ends just off the book", () => {
    for (const label of [right, { ...right, x: 40 }, { ...right, y: 60 }, { ...right, y: 340 }]) {
      const { tip, line, ink, head, length } = drawBookTooltip(book, label, underline, viewport, "Dune");
      const outside = Math.max(
        book.x - tip.x,
        tip.x - book.x - book.width,
        book.y - tip.y,
        tip.y - book.y - book.height,
      );
      expect(outside).toBeCloseTo(3, 5);
      expect(length).toBeGreaterThan(underline.width);
      expect(line + ink + head).not.toMatch(/NaN|Infinity/);
      // It sets off beneath the far end of the title.
      const start = Number(/^M([\d.]+)/.exec(line)?.[1]);
      const far = label.x > book.x ? label.x + underline.width : label.x;
      expect(Math.abs(start - far)).toBeLessThan(4);
    }
  });

  test("gives each book its own stroke and draws it the same way every time", () => {
    const draw = (name: string) => drawBookTooltip(book, right, underline, viewport, name).line;
    expect(new Set(["Dune", "Emma", "Ulysses", "Sapiens"].map(draw)).size).toBe(4);
    expect(draw("Dune")).toBe(draw("Dune"));
  });

  test("keeps an endpoint visible when part of a book is clipped", () => {
    const clipped = { x: 720, y: -80, width: 210, height: 70 };
    const { tip } = drawBookTooltip(clipped, { ...right, y: 60 }, underline, viewport, "Emma");
    expect(tip.y).toBe(10);
    expect(tip.x).toBeLessThanOrEqual(890);
  });
});
