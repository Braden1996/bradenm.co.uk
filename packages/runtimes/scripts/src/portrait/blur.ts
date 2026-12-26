import { HEIGHT, PIXELS, WIDTH } from "@bradenm/portrait-dots/frame";

/** One number for each pixel of the frame. */
export type Plane = Float32Array<ArrayBuffer>;

/** Beyond this a blur is made of three averages, which take the same time however wide they are. */
const WIDEST_KERNEL = 6;

/** Makes a plane from the pixels of others. */
export function plane(value: (pixel: number) => number): Plane {
  const made = new Float32Array(PIXELS);
  for (let pixel = 0; pixel < PIXELS; pixel += 1) made[pixel] = value(pixel);
  return made;
}

/** The average over a square of pixels, taking those outside the frame as nothing. */
function average(source: Plane, radius: number): Plane {
  const rows = new Float32Array(PIXELS);
  for (let y = 0; y < HEIGHT; y += 1) {
    const start = y * WIDTH;
    let sum = 0;
    for (let x = 0; x <= radius; x += 1) sum += source[start + x] ?? 0;
    for (let x = 0; x < WIDTH; x += 1) {
      rows[start + x] = sum;
      if (x + radius + 1 < WIDTH) sum += source[start + x + radius + 1] ?? 0;
      if (x - radius >= 0) sum -= source[start + x - radius] ?? 0;
    }
  }
  const averages = new Float32Array(PIXELS);
  const sums = new Float32Array(WIDTH);
  const share = 1 / (2 * radius + 1) ** 2;
  const add = (row: number, sign: 1 | -1) => {
    for (let x = 0; x < WIDTH; x += 1) sums[x] = (sums[x] ?? 0) + sign * (rows[row * WIDTH + x] ?? 0);
  };
  for (let y = 0; y <= radius; y += 1) add(y, 1);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) averages[y * WIDTH + x] = Math.max(0, (sums[x] ?? 0) * share);
    if (y + radius + 1 < HEIGHT) add(y + radius + 1, 1);
    if (y - radius >= 0) add(y - radius, -1);
  }
  return averages;
}

/** Folds a position past the edge back into the frame. */
function reflect(at: number, size: number) {
  if (at < 0) return -at;
  return at >= size ? 2 * size - 2 - at : at;
}

export function blur(source: Plane, sigma: number): Plane {
  if (sigma > WIDEST_KERNEL) {
    const radius = Math.round(Math.sqrt(4 * sigma * sigma + 1) / 2 - 0.5);
    return average(average(average(source, radius), radius), radius);
  }
  const radius = Math.ceil(sigma * 3);
  const weights = Array.from({ length: 2 * radius + 1 }, (_, index) =>
    Math.exp(-((index - radius) ** 2) / 2 / sigma / sigma),
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const rows = new Float32Array(PIXELS);
  const blurred = new Float32Array(PIXELS);
  for (const [index, weight] of weights.entries()) {
    const share = weight / total;
    for (let x = 0; x < WIDTH; x += 1) {
      const from = reflect(x + index - radius, WIDTH);
      for (let start = 0; start < PIXELS; start += WIDTH) {
        rows[start + x] = (rows[start + x] ?? 0) + share * (source[start + from] ?? 0);
      }
    }
  }
  for (const [index, weight] of weights.entries()) {
    const share = weight / total;
    for (let y = 0; y < HEIGHT; y += 1) {
      const from = reflect(y + index - radius, HEIGHT) * WIDTH;
      const to = y * WIDTH;
      for (let x = 0; x < WIDTH; x += 1) blurred[to + x] = (blurred[to + x] ?? 0) + share * (rows[from + x] ?? 0);
    }
  }
  return blurred;
}

/** The average over a square of pixels, counting only those inside the figure. */
export function averageWithin(source: Plane, radius: number, inside: Plane): Plane {
  return within((values) => average(values, radius), source, inside);
}

/** Blurs the figure without letting anything outside it bleed in. */
export function blurWithin(source: Plane, sigma: number, inside: Plane): Plane {
  return within((values) => blur(values, sigma), source, inside);
}

function within(smooth: (values: Plane) => Plane, source: Plane, inside: Plane) {
  const sums = smooth(plane((pixel) => (source[pixel] ?? 0) * (inside[pixel] ?? 0)));
  const weights = smooth(inside);
  return plane((pixel) => (sums[pixel] ?? 0) / Math.max(weights[pixel] ?? 0, 1e-3));
}
