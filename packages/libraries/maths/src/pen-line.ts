export interface PenPoint {
  x: number;
  y: number;
}

/** The same name always gives the same run of numbers from 0 up to 1, so a drawn thing keeps its shape. */
export function seededRandom(name: string): () => number {
  let state = 0x811c_9dc5;
  for (const character of name) state = Math.imul(state ^ (character.codePointAt(0) ?? 0), 0x0100_0193);
  return () => {
    state = (state + 0x6d2b_79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

const mix = (from: number, to: number, t: number) => from + (to - from) * t;

/** Sample a cubic curve from `from` to `to`, both ends included. */
export function sampleCurve(from: PenPoint, first: PenPoint, second: PenPoint, to: PenPoint, count = 60): PenPoint[] {
  return Array.from({ length: count + 1 }, (_, index) => {
    const t = index / count;
    const u = 1 - t;
    const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return {
      x: a * from.x + b * first.x + c * second.x + d * to.x,
      y: a * from.y + b * first.y + c * second.y + d * to.y,
    };
  });
}

/** Space the points of a line evenly, `step` apart, keeping both of its ends. */
export function evenPoints(points: PenPoint[], step = 2): PenPoint[] {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return [];
  const even = [first];
  let since = 0;
  let from = first;
  for (const to of points.slice(1)) {
    let left = Math.hypot(to.x - from.x, to.y - from.y);
    while (since + left >= step) {
      const t = (step - since) / left;
      from = { x: mix(from.x, to.x, t), y: mix(from.y, to.y, t) };
      even.push(from);
      left = Math.hypot(to.x - from.x, to.y - from.y);
      since = 0;
    }
    since += left;
    from = to;
  }
  if (since > 1e-6) even.push(last);
  return even;
}

/**
 * The outline of a line laid down by a nib. `width` gives its weight from start (0) to end (1);
 * the hand adds a slow swell and a slight tremor, so neither edge runs quite parallel to the other.
 */
export function nibOutline(points: PenPoint[], width: (progress: number) => number, random: () => number): PenPoint[] {
  const line = evenPoints(points);
  const swell = random() * 9;
  const tremor = random() * 9;
  const one: PenPoint[] = [];
  const other: PenPoint[] = [];
  for (const [index, point] of line.entries()) {
    const before = line[Math.max(0, index - 2)] ?? point;
    const after = line[Math.min(line.length - 1, index + 2)] ?? point;
    const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
    const across = { x: (before.y - after.y) / length, y: (after.x - before.x) / length };
    const weight = 1 + 0.13 * Math.sin(index * 0.11 + swell) + 0.07 * Math.sin(index * 0.37 + tremor);
    const half = (width(index / Math.max(1, line.length - 1)) * weight) / 2;
    const near = half + 0.16 * Math.sin(index * 0.9 + tremor);
    one.push({ x: point.x + across.x * near, y: point.y + across.y * near });
    other.push({ x: point.x - across.x * half, y: point.y - across.y * half });
  }
  return [...one, ...other.toReversed()];
}

/** SVG path data through the points in order. */
export const pathThrough = (points: PenPoint[]): string =>
  points.length ? `M${points.map((point) => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join("L")}` : "";
