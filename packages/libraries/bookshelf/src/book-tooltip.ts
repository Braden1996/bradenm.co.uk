import { clamp } from "@bradenm/maths/clamp";
import { penStroke, seededRandom, traceCurves } from "@bradenm/maths/pen-line";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Size {
  width: number;
  height: number;
}
interface Point {
  x: number;
  y: number;
}
interface Placement {
  x: number;
  y: number;
  side: "left" | "right" | "top" | "bottom";
}

const INSET = 10;
const GAP = 50;
const point = (value: Point) => `${value.x.toFixed(2)} ${value.y.toFixed(2)}`;

/**
 * Place the small paper in the nearest clear gutter, keeping its arrow off the cover.
 * A `name` gives its book an arrow of its own, drawn the same way each time.
 */
export function placeBookTooltip(
  book: Rect,
  note: Size,
  viewport: Size,
  name?: string,
): {
  line: string;
  head: string;
  tip: Point;
  x: number;
  y: number;
  side: "left" | "right" | "top" | "bottom";
} {
  const center = { x: book.x + book.width / 2, y: book.y + book.height / 2 };
  const maxX = Math.max(INSET, viewport.width - note.width - INSET);
  const maxY = Math.max(INSET, viewport.height - note.height - INSET);
  const x = clamp(center.x - note.width / 2 + 18, INSET, maxX);
  const y = clamp(center.y - note.height / 2 + 16, INSET, maxY);
  const candidates: Placement[] = [
    { side: "right", x: book.x + book.width + GAP, y },
    { side: "left", x: book.x - note.width - GAP, y },
    { side: "bottom", x, y: book.y + book.height + GAP },
    { side: "top", x, y: book.y - note.height - GAP },
  ];
  const overflow = (position: Placement) =>
    Math.max(0, INSET - position.x) +
    Math.max(0, position.x - maxX) +
    Math.max(0, INSET - position.y) +
    Math.max(0, position.y - maxY);
  const candidate = candidates.toSorted((a, b) => overflow(a) - overflow(b))[0];
  if (!candidate) throw new Error("A tooltip needs a placement");
  const placed = {
    ...candidate,
    x: clamp(candidate.x, INSET, maxX),
    y: clamp(candidate.y, INSET, maxY),
  };
  const horizontal = placed.side === "left" || placed.side === "right";
  const direction = placed.side === "right" || placed.side === "bottom" ? -1 : 1;
  const random = name === undefined ? () => 0.5 : seededRandom(name);
  // The pen leaves and lands a little off centre, never twice in the same two places.
  const leave = (random() - 0.5) * 0.5;
  const land = (random() - 0.5) * 0.4;
  const start: Point = horizontal
    ? { x: placed.x + (direction < 0 ? -5 : note.width + 5), y: placed.y + note.height * (0.5 + leave) }
    : { x: placed.x + note.width * (0.5 + leave), y: placed.y + (direction < 0 ? -5 : note.height + 5) };
  const tip: Point = horizontal
    ? { x: direction < 0 ? book.x + book.width + 4 : book.x - 4, y: center.y + book.height * land }
    : { x: center.x + book.width * land, y: direction < 0 ? book.y + book.height + 4 : book.y - 4 };
  // A partially clipped book still gets a visible endpoint at the edge of the table.
  tip.x = clamp(tip.x, INSET, viewport.width - INSET);
  tip.y = clamp(tip.y, INSET, viewport.height - INSET);
  const curves = traceCurves(
    penStroke((t) => ({ x: start.x + (tip.x - start.x) * t, y: start.y + (tip.y - start.y) * t }), random),
    12,
  );
  const last = curves.at(-1);
  const heading = last ? Math.atan2(tip.y - last.second.y, tip.x - last.second.x) : 0;
  // Two flicks of the pen: rarely the same length, and each with a slight curve.
  const wing = (turn: number) => {
    const size = 5.5 + random() * 2.5;
    const angle = heading + Math.PI + turn * (0.42 + random() * 0.24);
    const end = { x: tip.x + Math.cos(angle) * size, y: tip.y + Math.sin(angle) * size };
    const middle = {
      x: tip.x + Math.cos(angle - turn * 0.16) * size * 0.5,
      y: tip.y + Math.sin(angle - turn * 0.16) * size * 0.5,
    };
    return { end, middle };
  };
  const one = wing(1);
  const two = wing(-1);
  return {
    ...placed,
    line: `M ${point(start)} ${curves.map((curve) => `C ${point(curve.first)} ${point(curve.second)} ${point(curve.end)}`).join(" ")}`,
    head: `M ${point(one.end)} Q ${point(one.middle)} ${point(tip)} Q ${point(two.middle)} ${point(two.end)}`,
    tip,
  };
}
