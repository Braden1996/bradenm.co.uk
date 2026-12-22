interface PenPoint {
  x: number;
  y: number;
}
export interface PenCurve {
  first: PenPoint;
  second: PenPoint;
  end: PenPoint;
}
export type PenPath = (progress: number) => PenPoint;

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

/** Follow a path with cubic curves that share their position and direction at every join. */
export function traceCurves(path: PenPath, spans: number): PenCurve[] {
  const nudge = 1e-3;
  const slope = (t: number): PenPoint => {
    const from = Math.max(0, t - nudge);
    const to = Math.min(1, t + nudge);
    const a = path(from);
    const b = path(to);
    return { x: (b.x - a.x) / (to - from), y: (b.y - a.y) / (to - from) };
  };
  const reach = 1 / spans / 3;
  return Array.from({ length: spans }, (_, index) => {
    const start = path(index / spans);
    const end = path((index + 1) / spans);
    const leaving = slope(index / spans);
    const arriving = slope((index + 1) / spans);
    return {
      first: { x: start.x + leaving.x * reach, y: start.y + leaving.y * reach },
      second: { x: end.x - arriving.x * reach, y: end.y - arriving.y * reach },
      end,
    };
  });
}

/**
 * Lend a path a hand's own character: a bow, a swing, a late turn, a curl or a wander.
 * With `level`, both ends keep the direction the path already had.
 */
export function penStroke(path: PenPath, random: () => number, level = false): PenPath {
  const start = path(0);
  const end = path(1);
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const along = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
  const character = random();
  const side = random() < 0.5 ? -1 : 1;
  const swell = Math.min(28, length * (0.14 + random() * 0.16)) * side;
  const settle = (t: number) => Math.sin(Math.PI * t) ** (level ? 2 : 1);
  const shape = (t: number): PenPoint => {
    if (character < 0.28) return { x: 0, y: swell * settle(t) };
    if (character < 0.48) return { x: 0, y: swell * 0.8 * Math.sin(2 * Math.PI * t) * settle(t) };
    if (character < 0.68) return { x: 0, y: swell * settle(t ** 1.8) };
    if (character < 0.86) {
      const radius = Math.min(11, 4 + length * 0.05);
      const u = Math.min(1, Math.max(0, (t - 0.26) / 0.48));
      const turn = 2 * Math.PI * u * u * (3 - 2 * u);
      return { x: radius * Math.sin(turn), y: side * radius * (1 - Math.cos(turn)) + swell * 0.35 * settle(t) };
    }
    return { x: 0, y: swell * 0.55 * Math.sin(3 * Math.PI * t) * settle(t) };
  };
  return (t) => {
    const point = path(t);
    const offset = shape(t);
    return {
      x: point.x + along.x * offset.x - along.y * offset.y,
      y: point.y + along.y * offset.x + along.x * offset.y,
    };
  };
}
