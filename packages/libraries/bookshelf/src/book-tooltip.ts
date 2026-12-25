import { clamp } from "@bradenm/maths/clamp";
import { nibOutline, pathThrough, sampleCurve, seededRandom, type PenPoint } from "@bradenm/maths/pen-line";

interface Size {
  width: number;
  height: number;
}
interface Rect extends Size {
  x: number;
  y: number;
}
/** Where the line runs beneath a title, measured from the label's top left corner. */
interface Underline {
  width: number;
  y: number;
}

const INSET = 10;
/** Distances to try between a book and its label, nearest first. */
const GAPS = [30, 44, 60];
const DIRECTIONS = 32;

const middle = (rect: Rect): PenPoint => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * Find the clearest spot around a book for its label: inside the view, off the book, over as
 * little of the `neighbours` as possible, and to one side, so the line can reach the book
 * without crossing the words.
 */
export function placeBookTooltip(book: Rect, note: Size, viewport: Size, neighbours: Rect[] = []): PenPoint {
  const center = middle(book);
  const maxX = Math.max(INSET, viewport.width - note.width - INSET);
  const maxY = Math.max(INSET, viewport.height - note.height - INSET);
  const berth = { x: book.x - 12, y: book.y - 12, width: book.width + 24, height: book.height + 24 };
  let best = { x: INSET, y: INSET };
  let least = Infinity;
  for (const gap of GAPS) {
    for (let index = 0; index < DIRECTIONS; index += 1) {
      const angle = (index / DIRECTIONS) * 2 * Math.PI;
      const along = { x: Math.cos(angle), y: Math.sin(angle) };
      const reach = Math.min(
        (book.width / 2 + gap + note.width / 2) / Math.max(1e-6, Math.abs(along.x)),
        (book.height / 2 + gap * 0.8 + note.height / 2) / Math.max(1e-6, Math.abs(along.y)),
      );
      const x = clamp(center.x + along.x * reach - note.width / 2, INSET, maxX);
      const y = clamp(center.y + along.y * reach - note.height / 2, INSET, maxY);
      const label = { x, y, ...note };
      const across = Math.min(center.x + 8 - x, x + note.width + 8 - center.x);
      const away = Math.hypot(x + note.width / 2 - center.x, y + note.height / 2 - center.y);
      let cost = gap * 6 + away * 1.2 + overlap(label, berth) * 40;
      if (across > 0) cost += 2500 + across * 40;
      for (const neighbour of neighbours) cost += overlap(label, neighbour);
      if (cost < least) {
        least = cost;
        best = { x, y };
      }
    }
  }
  return best;
}

/** The point just off a book's edge that faces `from`, and the way that edge looks. */
function landing(book: Rect, from: PenPoint, drift: number): { tip: PenPoint; facing: PenPoint } {
  const center = middle(book);
  const toward = { x: from.x - center.x, y: from.y - center.y };
  const beside = Math.abs(toward.x) / book.width > Math.abs(toward.y) / book.height;
  const reach = Math.min(
    (book.width / 2 + 3) / Math.max(1e-6, Math.abs(toward.x)),
    (book.height / 2 + 3) / Math.max(1e-6, Math.abs(toward.y)),
  );
  return {
    tip: {
      x: center.x + toward.x * reach + (beside ? 0 : book.width * drift),
      y: center.y + toward.y * reach + (beside ? book.height * drift : 0),
    },
    facing: beside ? { x: Math.sign(toward.x), y: 0 } : { x: 0, y: Math.sign(toward.y) || 1 },
  };
}

const HEAD_SPREAD = 0.45;

/**
 * One stroke of the pen: it underlines the title of the label placed at `label`, then carries on
 * to the book. The title, the book's place and its `name` together give each book a line of its own,
 * drawn the same way every time.
 */
export function drawBookTooltip(
  book: Rect,
  label: Rect,
  underline: Underline,
  viewport: Size,
  name: string,
): { line: string; ink: string; head: string; tip: PenPoint; length: number } {
  const random = seededRandom(name);
  const center = middle(book);
  const leftward = center.x < label.x + label.width / 2;
  const y = label.y + underline.y;
  // Going down past the byline, clear the longer of the two before turning.
  const reach = center.y > y ? Math.max(underline.width, label.width) : underline.width;
  const start = { x: leftward ? label.x + underline.width + 3 : label.x - 3, y: y + (random() - 0.5) * 2 };
  const leave = { x: leftward ? label.x - 2 : label.x + reach + 2, y: y + (random() - 0.5) * 2 };
  const way = leftward ? -1 : 1;
  const run = Math.abs(leave.x - start.x);
  const { tip, facing } = landing(book, leave, (random() - 0.5) * 0.22);
  // A partly hidden book still gets a visible end to its line.
  // Rising or dropping to a book that reaches over the label, keep to the side the pen leaves by.
  if (facing.x === 0) {
    const side = leave.x + (leftward ? -8 : 8);
    const wanted = leftward ? Math.min(tip.x, side) : Math.max(tip.x, side);
    if (wanted > book.x && wanted < book.x + book.width) tip.x = wanted;
  }
  tip.x = clamp(tip.x, INSET, viewport.width - INSET);
  tip.y = clamp(tip.y, INSET, viewport.height - INSET);
  const distance = Math.hypot(tip.x - leave.x, tip.y - leave.y);
  const pull = distance * (0.42 + random() * 0.25);
  const lean = (random() - 0.5) * 0.9;
  const bow = (random() - 0.5) * 3;
  const points = [
    ...sampleCurve(
      start,
      { x: start.x + (way * run) / 3, y: start.y + bow },
      { x: leave.x - (way * run) / 3, y: leave.y },
      leave,
    ),
    ...sampleCurve(
      leave,
      { x: leave.x + way * pull, y: leave.y },
      { x: tip.x + (facing.x - facing.y * lean) * pull, y: tip.y + (facing.y + facing.x * lean) * pull },
      tip,
    ).slice(1),
  ];
  let length = 0;
  for (const [index, point] of points.slice(1).entries()) {
    const before = points[index] ?? point;
    length += Math.hypot(point.x - before.x, point.y - before.y);
  }
  const turn = run / length;
  // Heavy under the title, lighter as the pen travels.
  const weight = (t: number) => {
    if (t < 0.03) return 1.2 + (t / 0.03) * 2.8;
    return t < turn ? 4 - (t / turn) * 1.2 : 2.8 - ((t - turn) / (1 - turn)) * 0.9;
  };
  const before = points.at(-4) ?? leave;
  const heading = Math.atan2(tip.y - before.y, tip.x - before.x);
  const flick = (side: number) => {
    const angle = heading + Math.PI + side * (HEAD_SPREAD + random() * 0.25);
    const size = 7.2 + random() * 3.6;
    const along = (turned: number, part: number) => ({
      x: tip.x + Math.cos(angle - side * turned) * size * part,
      y: tip.y + Math.sin(angle - side * turned) * size * part,
    });
    const stroke = sampleCurve(tip, along(0.25, 0.35), along(0.15, 0.7), along(0, 1), 12);
    return `${pathThrough(nibOutline(stroke, (t) => 2.3 * (1 - 0.75 * t), random))}Z`;
  };
  return {
    line: pathThrough(points),
    ink: `${pathThrough(nibOutline(points, weight, random))}Z`,
    head: flick(1) + flick(-1),
    tip,
    length,
  };
}
