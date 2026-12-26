import { at } from "./grid";

/** The sprite, the mesh over it, and how much of a movement the website ever shows. */
export const FRAME = { width: 150, height: 180 };
export const STEP = 10;
export const COLUMNS = FRAME.width / STEP + 1;
export const ROWS = FRAME.height / STEP + 1;
export const VERTICES = COLUMNS * ROWS;
export const MAX_FRACTION = 0.62;

/** The neighbours a gaze can move towards, as columns and rows of the sheet. */
export const DIRECTIONS = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
] as const;

/** How far each vertex moves towards each neighbour: x and y for every vertex, one direction after another. */
export type Movement = Float64Array;

/** Half of a mesh square: its right-angled corner, the corner across from that, and the one below or above it. */
interface Triangle {
  readonly corner: number;
  readonly across: number;
  readonly down: number;
  /** The second half of a square points the other way. */
  readonly sign: 1 | -1;
}

const TRIANGLES: readonly Triangle[] = Array.from({ length: VERTICES }, (_, topLeft) => topLeft).flatMap(
  (topLeft): Triangle[] => {
    if (topLeft % COLUMNS === COLUMNS - 1 || topLeft >= VERTICES - COLUMNS) return [];
    const [topRight, bottomLeft, bottomRight] = [topLeft + 1, topLeft + COLUMNS, topLeft + COLUMNS + 1];
    return [
      { corner: topLeft, across: topRight, down: bottomLeft, sign: 1 },
      { corner: bottomRight, across: bottomLeft, down: topRight, sign: -1 },
    ];
  },
);

/** A 2×2 matrix, row by row. As a triangle's stretch, it says how x and then y change across and down it. */
type Matrix = readonly [number, number, number, number];

/** The larger and smaller of the two amounts a matrix can stretch by. */
function stretches([a, b, c, d]: Matrix): [number, number] {
  const sum = Math.hypot(a + d, c - b);
  const gap = Math.hypot(a - d, c + b);
  return [(sum + gap) / 2, Math.abs(sum - gap) / 2];
}

/** The nearest matrix that stretches nothing by more than the limit. */
function limitStretch(matrix: Matrix, limit: number): Matrix {
  const [large, small] = stretches(matrix);
  if (large <= limit) return matrix;
  const [a, b, c, d] = matrix;
  // The part of the matrix that lies along its larger stretch, found from its square.
  const angle = Math.atan2(2 * (a * b + c * d), a * a + c * c - b * b - d * d) / 2;
  const [x, y] = [Math.cos(angle), Math.sin(angle)];
  const [alongX, alongY] = [a * x + b * y, c * x + d * y];
  const [asideX, asideY] = [b * x - a * y, d * x - c * y];
  const along = limit / large;
  const aside = small > limit ? limit / small : 1;
  return [
    alongX * along * x - asideX * aside * y,
    alongX * along * y + asideX * aside * x,
    alongY * along * x - asideY * aside * y,
    alongY * along * y + asideY * aside * x,
  ];
}

/**
 * The mixtures of directions that can stretch a triangle most. The website mixes them bilinearly round the
 * drawing it shows, and stretch is convex in that, so its largest value is at a corner of the mixture:
 * furthest towards one neighbour, or furthest towards a diagonal and the two beside it.
 */
function mixtures(directions: number): number[][] {
  const single = Array.from({ length: directions }, (_, wanted) =>
    Array.from({ length: directions }, (_value, direction) => (direction === wanted ? MAX_FRACTION : 0)),
  );
  if (directions !== DIRECTIONS.length) return single;
  const diagonal = DIRECTIONS.flatMap(([x, y]) => {
    if (x === 0 || y === 0) return [];
    const mixture = DIRECTIONS.map(([dx, dy]) => {
      if (dx === x && dy === y) return MAX_FRACTION ** 2;
      return (dx === x && dy === 0) || (dx === 0 && dy === y) ? MAX_FRACTION * (1 - MAX_FRACTION) : 0;
    });
    return [mixture];
  });
  return [...single, ...diagonal];
}

/** The stretch of every triangle, in every mixture. */
function measureStretch(movement: Movement, weights: number[][]): Matrix[] {
  return weights.flatMap((mixture) => {
    const parts = mixture.flatMap((weight, direction) => (weight ? [{ weight, start: direction * VERTICES }] : []));
    return TRIANGLES.map(({ corner, across, down, sign }): Matrix => {
      const change = (vertex: number, axis: 0 | 1) =>
        (sign / STEP) *
        parts.reduce(
          (sum, { weight, start }) =>
            sum + weight * (at(movement, (start + vertex) * 2 + axis) - at(movement, (start + corner) * 2 + axis)),
          0,
        );
      return [change(across, 0), change(down, 0), change(across, 1), change(down, 1)];
    });
  });
}

/** The most that any mixture stretches or squashes the drawing: 0.35 keeps lengths within 0.65 to 1.35. */
export function largestStretch(movement: Movement, directions: number): number {
  const all = measureStretch(movement, mixtures(directions));
  return all.reduce((largest, matrix) => Math.max(largest, stretches(matrix)[0]), 0);
}

/** The smallest a triangle gets, against its size at rest. Below nothing, it has folded over. */
export function smallestArea(movement: Movement, directions: number): number {
  const all = measureStretch(movement, mixtures(directions));
  return all.reduce((smallest, [a, b, c, d]) => Math.min(smallest, (1 + a) * (1 + d) - b * c), Infinity);
}

/**
 * Equations that each involve only values stored close together, solved by Cholesky's method. The factor is
 * kept row by row, with each row's own value last.
 */
class BandedSystem {
  readonly #band: number;
  readonly #size: number;
  readonly #factor: Float64Array;

  constructor(size: number, band: number, entries: Iterable<readonly [number, number, number]>) {
    this.#size = size;
    this.#band = band;
    this.#factor = new Float64Array(size * (band + 1));
    for (const [row, column, value] of entries) {
      if (column > row) continue;
      const index = this.#index(row, column);
      this.#factor[index] = at(this.#factor, index) + value;
    }
    for (let row = 0; row < size; row += 1) {
      for (let column = Math.max(0, row - band); column <= row; column += 1) this.#eliminate(row, column);
    }
  }

  #index(row: number, column: number) {
    return row * (this.#band + 1) + this.#band - (row - column);
  }

  #eliminate(row: number, column: number) {
    const factor = this.#factor;
    const index = this.#index(row, column);
    let value = at(factor, index);
    for (let before = Math.max(0, row - this.#band); before < column; before += 1) {
      value -= at(factor, this.#index(row, before)) * at(factor, this.#index(column, before));
    }
    factor[index] = row === column ? Math.sqrt(value) : value / at(factor, this.#index(column, column));
  }

  /** Replaces the right-hand side with the answer. */
  solve(values: Float64Array): void {
    const factor = this.#factor;
    for (let row = 0; row < this.#size; row += 1) {
      let value = at(values, row);
      for (let column = Math.max(0, row - this.#band); column < row; column += 1) {
        value -= at(factor, this.#index(row, column)) * at(values, column);
      }
      values[row] = value / at(factor, this.#index(row, row));
    }
    for (let row = this.#size - 1; row >= 0; row -= 1) {
      const value = at(values, row) / at(factor, this.#index(row, row));
      values[row] = value;
      for (let column = Math.max(0, row - this.#band); column < row; column += 1) {
        values[column] = at(values, column) - at(factor, this.#index(row, column)) * value;
      }
    }
  }
}

const STRETCH_LIMIT = 0.33;
const PENALTY = 400;
const MAX_ROUNDS = 300;
const TOLERANCE = 0.0005;

export interface Regularization {
  readonly regularized: boolean;
  readonly iterations?: number;
  readonly maximumCorrection: number;
  readonly rmsCorrection: number;
}

/** One end of a triangle's side in one direction, and how much of it a mixture's stretch takes. */
interface Term {
  readonly unknown: number;
  readonly factor: number;
}

export function toMillionths(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function describeCorrection(before: Movement, after: Movement) {
  const distances = Array.from({ length: before.length / 2 }, (_, vertex) =>
    Math.hypot(at(after, vertex * 2) - at(before, vertex * 2), at(after, vertex * 2 + 1) - at(before, vertex * 2 + 1)),
  );
  const squares = distances.reduce((sum, distance) => sum + distance ** 2, 0);
  return {
    maximumCorrection: toMillionths(Math.max(...distances)),
    rmsCorrection: toMillionths(Math.sqrt(squares / distances.length)),
  };
}

/** Numbers what may move by vertex and then by direction, which keeps neighbours close together. */
function numberUnknowns(movement: Movement, directions: number) {
  const unknowns = new Map<number, number>();
  for (let vertex = 0; vertex < VERTICES; vertex += 1) {
    for (let direction = 0; direction < directions; direction += 1) {
      const place = direction * VERTICES + vertex;
      if (at(movement, place * 2) || at(movement, place * 2 + 1)) unknowns.set(place, unknowns.size);
    }
  }
  return unknowns;
}

/** Each triangle's two sides, across it and down it, in each mixture. */
function listSides(weights: number[][], unknowns: Map<number, number>): Term[][] {
  return weights.flatMap((mixture) =>
    TRIANGLES.flatMap(({ corner, across, down, sign }) =>
      [across, down].map((end) =>
        mixture.flatMap((weight, direction): Term[] =>
          (
            [
              [end, 1],
              [corner, -1],
            ] as const
          ).flatMap(([vertex, side]) => {
            const unknown = unknowns.get(direction * VERTICES + vertex);
            return weight && unknown !== undefined ? [{ unknown, factor: (side * sign * weight) / STEP }] : [];
          }),
        ),
      ),
    ),
  );
}

/** The equations for the movement nearest to both the one measured and the triangles as limited. */
function assemble(size: number, sides: Term[][]) {
  const entries = Array.from({ length: size }, (_, index): [number, number, number] => [index, index, 1]);
  let band = 0;
  for (const terms of sides) {
    for (const first of terms) {
      for (const second of terms) {
        entries.push([first.unknown, second.unknown, PENALTY * first.factor * second.factor]);
        band = Math.max(band, first.unknown - second.unknown);
      }
    }
  }
  return new BandedSystem(size, band, entries);
}

/** Limits each triangle by itself. `owed` is how far it has been kept from what it wanted so far. */
function limitTriangles(stretch: Matrix[], owed: Matrix[]) {
  let gap = 0;
  const kept: Matrix[] = [];
  const left: Matrix[] = [];
  for (const [triangle, matrix] of stretch.entries()) {
    const [a, b, c, d] = owed[triangle] ?? [0, 0, 0, 0];
    const wanted: Matrix = [matrix[0] + a, matrix[1] + b, matrix[2] + c, matrix[3] + d];
    const limited = limitStretch(wanted, STRETCH_LIMIT);
    gap = Math.max(gap, ...matrix.map((value, cell) => Math.abs(value - at(limited, cell))));
    kept.push(limited);
    left.push([wanted[0] - limited[0], wanted[1] - limited[1], wanted[2] - limited[2], wanted[3] - limited[3]]);
  }
  return { kept, owed: left, gap };
}

/**
 * Keeps the measured movement, while limiting how much it stretches any one place.
 *
 * It finds the nearest movement whose every triangle, in every mixture, stretches by at most 0.33. Unlike
 * scaling the whole head's movement down, this leaves movement that stretches nothing alone. Vertices that
 * did not move, such as those on the fixed body, still do not. The method is ADMM: in turn, limit each
 * triangle by itself, then find the movement nearest to all of those at once.
 */
export function limitMovement(original: Movement, directions: number): [Movement, Regularization] {
  const weights = mixtures(directions);
  const stretch = measureStretch(original, weights);
  if (stretch.every((matrix) => stretches(matrix)[0] <= STRETCH_LIMIT)) {
    return [original, { regularized: false, maximumCorrection: 0, rmsCorrection: 0 }];
  }
  const unknowns = numberUnknowns(original, directions);
  const sides = listSides(weights, unknowns);
  const system = assemble(unknowns.size, sides);
  const result = Float64Array.from(original);
  let state = { kept: stretch, owed: stretch.map((): Matrix => [0, 0, 0, 0]), gap: Infinity };
  let iterations = 0;
  do {
    iterations += 1;
    for (const axis of [0, 1] as const) {
      const right = new Float64Array(unknowns.size);
      for (const [place, unknown] of unknowns) right[unknown] = at(original, place * 2 + axis);
      for (const [index, terms] of sides.entries()) {
        const triangle = Math.floor(index / 2);
        const cell = axis * 2 + (index % 2);
        const target = PENALTY * (at(state.kept[triangle] ?? [], cell) - at(state.owed[triangle] ?? [], cell));
        for (const { unknown, factor } of terms) right[unknown] = at(right, unknown) + target * factor;
      }
      system.solve(right);
      for (const [place, unknown] of unknowns) result[place * 2 + axis] = at(right, unknown);
    }
    state = limitTriangles(measureStretch(result, weights), state.owed);
  } while (iterations < MAX_ROUNDS && (iterations % 10 !== 0 || state.gap >= TOLERANCE));
  return [result, { regularized: true, iterations, ...describeCorrection(original, result) }];
}
