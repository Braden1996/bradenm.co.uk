type Numbers = Float32Array | Float64Array;

/** One number for each pixel, row by row. */
export interface Grid {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

/** How far each pixel moves, across and down. */
export interface Flow {
  readonly x: Grid;
  readonly y: Grid;
}

export function createGrid(width: number, height: number): Grid {
  return { width, height, data: new Float32Array(width * height) };
}

/** A number from a list that the caller knows to be long enough. */
export function at(numbers: Numbers | readonly number[], index: number): number {
  return numbers[index] ?? 0;
}

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Rounds a half to the even number beside it, so that halves do not drift upwards. */
export function roundHalfEven(value: number): number {
  const rounded = Math.round(value);
  return rounded - value === 0.5 && rounded % 2 !== 0 ? rounded - 1 : rounded;
}

/** A pixel, or the nearest one there is when it lies outside. */
function nearest({ width, height, data }: Grid, x: number, y: number) {
  return at(data, clamp(y, 0, height - 1) * width + clamp(x, 0, width - 1));
}

/** The value between pixels. Outside the grid, its edge carries on. */
export function sample(grid: Grid, x: number, y: number): number {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const across = x - left;
  const down = y - top;
  return (
    (nearest(grid, left, top) * (1 - across) + nearest(grid, left + 1, top) * across) * (1 - down) +
    (nearest(grid, left, top + 1) * (1 - across) + nearest(grid, left + 1, top + 1) * across) * down
  );
}

/** Makes a grid by working each pixel out from where it is. */
export function draw(width: number, height: number, value: (x: number, y: number) => number): Grid {
  const grid = createGrid(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) grid.data[y * width + x] = value(x, y);
  }
  return grid;
}

/** How much of a pixel falls within a larger one. */
function overlap(pixel: number, target: number, scale: number) {
  return Math.max(0, Math.min(pixel + 1, (target + 1) * scale) - Math.max(pixel, target * scale));
}

/** Half the size, each pixel the rounded mean of the area it covers. An odd last row or column is shared out. */
export function halve(grid: Grid): Grid {
  const width = Math.floor(grid.width / 2);
  const height = Math.floor(grid.height / 2);
  const [across, down] = [grid.width / width, grid.height / height];
  // As OpenCV does: whole pixels round a half up, and shared ones round it to even.
  const round = Number.isInteger(across) && Number.isInteger(down) ? Math.round : roundHalfEven;
  return draw(width, height, (x, y) => {
    let sum = 0;
    for (let row = Math.floor(y * down); row < Math.min(grid.height, (y + 1) * down); row += 1) {
      for (let column = Math.floor(x * across); column < Math.min(grid.width, (x + 1) * across); column += 1) {
        sum += nearest(grid, column, row) * overlap(column, x, across) * overlap(row, y, down);
      }
    }
    return round(sum / (across * down));
  });
}

export function enlarge(grid: Grid, width: number, height: number, gain: number): Grid {
  const [across, down] = [grid.width / width, grid.height / height];
  return draw(width, height, (x, y) => gain * sample(grid, (x + 0.5) * across - 0.5, (y + 0.5) * down - 0.5));
}

/** The pixel an edge reflects, when the one asked for is past it. */
export function mirror(index: number, length: number): number {
  return length - 1 - Math.abs(length - 1 - Math.abs(index));
}

/** Softens a grid, whose edge acts as a mirror. */
export function blur(grid: Grid, sigma: number): Grid {
  const radius = Math.round(sigma * 4);
  const weights = Array.from({ length: radius * 2 + 1 }, (_, index) =>
    Math.exp(-((index - radius) ** 2) / (2 * sigma * sigma)),
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const pass = (source: Grid, dx: number, dy: number) =>
    draw(source.width, source.height, (x, y) => {
      let sum = 0;
      for (let step = -radius; step <= radius; step += 1) {
        const column = mirror(x + step * dx, source.width);
        const row = mirror(y + step * dy, source.height);
        sum += at(weights, step + radius) * at(source.data, row * source.width + column);
      }
      return sum / total;
    });
  return pass(pass(grid, 1, 0), 0, 1);
}

/** The difference between the pixels on either side, along one axis. */
export function difference(grid: Grid, dx: 0 | 1, dy: 0 | 1): Grid {
  return draw(grid.width, grid.height, (x, y) => nearest(grid, x + dx, y + dy) - nearest(grid, x - dx, y - dy));
}
