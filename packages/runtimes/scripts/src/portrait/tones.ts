import { clamp } from "@bradenm/maths/clamp";
import { HEIGHT, PIXELS, WIDTH } from "@bradenm/portrait-dots/frame";
import { smoothstep } from "@bradenm/portrait-dots/story-pose";

import { averageWithin, blur, blurWithin, plane, type Plane } from "./blur";

/** What counts as darkest and lightest. A picture's other frames borrow its own, so that they match it. */
export type Levels = readonly [darkest: number, lightest: number];

export interface Tones {
  /** How much ink each spot wants, from 0 to 1. */
  readonly ink: Plane;
  readonly inside: Plane;
  readonly levels: Levels;
}

/** How the darkness left after texture is taken off becomes ink: the darks are opened up. */
const DARKS = [
  [0, 0],
  [0.2, 0.17],
  [0.45, 0.39],
  [0.7, 0.57],
  [0.8, 0.64],
  [0.9, 0.75],
  [1, 0.88],
] as const;

function alongRamp(value: number) {
  const found = DARKS.findIndex(([to]) => value <= to);
  const next = found === -1 ? DARKS.length - 1 : Math.max(1, found);
  const [from, low] = DARKS[next - 1] ?? [0, 0];
  const [to, high] = DARKS[next] ?? [1, 1];
  return low + (high - low) * clamp((value - from) / (to - from), 0, 1);
}

/** Pulls a value towards a limit it never reaches. */
const limit = (value: number, most: number) => most * Math.tanh(value / most);

const at = (values: Plane, pixel: number) => values[pixel] ?? 0;

/**
 * Smooths a picture but keeps its edges: flat parts turn to their average, and busy ones are left alone.
 * @param busy how much a patch has to vary before it counts as an edge.
 */
function keepEdges(source: Plane, radius: number, busy: number, inside: Plane) {
  const average = (values: Plane) => averageWithin(values, radius, inside);
  const mean = average(source);
  const squares = average(plane((pixel) => at(source, pixel) ** 2));
  const kept = plane((pixel) => {
    const varies = Math.max(0, at(squares, pixel) - at(mean, pixel) ** 2);
    return varies / (varies + busy);
  });
  const slope = average(kept);
  const offset = average(plane((pixel) => at(mean, pixel) * (1 - at(kept, pixel))));
  return plane((pixel) => at(slope, pixel) * at(source, pixel) + at(offset, pixel));
}

/** Evens out the light: large differences are pulled together and small ones are kept. */
function evenOut(light: Plane, inside: Plane) {
  const large = keepEdges(light, 26, 0.18, inside);
  const middling = blurWithin(light, 1.4, inside);
  return plane(
    (pixel) =>
      0.8 * at(large, pixel) +
      1.3 * (at(middling, pixel) - at(large, pixel)) +
      1.7 * (at(light, pixel) - at(middling, pixel)),
  );
}

function findLevels(light: Plane, opacity: Plane): Levels {
  const seen: number[] = [];
  for (let pixel = 0; pixel < PIXELS; pixel += 7) if (at(opacity, pixel) > 0.9) seen.push(at(light, pixel));
  seen.sort((a, b) => a - b);
  return [seen[Math.floor(seen.length * 0.03)] ?? 0, seen[Math.floor(seen.length * 0.985)] ?? 1];
}

/** How surely the lines around each pixel all run one way, as folds and hair do, from 0 to 1. */
function readRuns(dark: Plane, inside: Plane) {
  const smooth = blurWithin(dark, 2.2, inside);
  const across = new Float32Array(PIXELS);
  const both = new Float32Array(PIXELS);
  const down = new Float32Array(PIXELS);
  for (let y = 3; y < HEIGHT - 3; y += 1) {
    for (let x = 3; x < WIDTH - 3; x += 1) {
      const pixel = y * WIDTH + x;
      const clear = inside[pixel - 3] && inside[pixel + 3] && inside[pixel - 3 * WIDTH] && inside[pixel + 3 * WIDTH];
      if (!clear) continue;
      const slopeX = (at(smooth, pixel + 1) - at(smooth, pixel - 1)) * 4;
      const slopeY = (at(smooth, pixel + WIDTH) - at(smooth, pixel - WIDTH)) * 4;
      across[pixel] = slopeX * slopeX;
      both[pixel] = slopeX * slopeY;
      down[pixel] = slopeY * slopeY;
    }
  }
  const [xx, xy, yy] = [blur(across, 7), blur(both, 7), blur(down, 7)];
  return plane((pixel) => {
    const strength = at(xx, pixel) + at(yy, pixel) + 2e-4;
    return Math.hypot(at(xx, pixel) - at(yy, pixel), 2 * at(xy, pixel)) / strength;
  });
}

/** Opens the darks, and spends the room that makes on texture. */
function bringOutTexture(dark: Plane, inside: Plane) {
  const large = keepEdges(dark, 22, 0.012, inside);
  const soft = (sigma: number) => blurWithin(dark, sigma, inside);
  const [fine, small, medium, wide] = [soft(1.3), soft(4.5), soft(6), soft(26)];
  const varies = blurWithin(
    plane((pixel) => (at(fine, pixel) - at(large, pixel)) ** 2),
    14,
    inside,
  );
  const runs = readRuns(dark, inside);
  return plane((pixel) => {
    if (!inside[pixel]) return 0;
    const base = at(large, pixel);
    const opened = alongRamp(base);
    const texture = Math.sqrt(at(varies, pixel));
    // Lines that run somewhere are made stronger. Speckle that runs nowhere is camera noise.
    const run = Math.max(smoothstep(0.22, 0.62, at(runs, pixel)), clamp((texture - 0.05) / 0.05, 0, 1));
    const gain = 0.75 + (clamp(0.085 / (texture + 0.012), 1.25, 3.2) - 0.75) * run;
    const detail =
      1.22 * gain * (at(fine, pixel) - base) +
      (0.5 + 1.05 * (base > 0.6 ? run : 1)) * (at(fine, pixel) - at(small, pixel)) +
      1.5 * (0.55 + 0.45 * run) * (at(dark, pixel) - at(fine, pixel));
    // A large quiet dark, such as plain cloth, keeps its folds but only just.
    const quiet = smoothstep(0.52, 0.66, base) * (1 - smoothstep(0.055, 0.1, texture));
    const calm =
      0.03 +
      limit(1.6 * (at(medium, pixel) - at(wide, pixel)), 0.14) * 0.6 +
      limit(1.75 * (at(fine, pixel) - at(medium, pixel)), 0.115);
    let ink = opened + detail + (calm - detail) * quiet;
    if (ink > 0.8) ink = 0.8 + limit(ink - 0.8, 0.17);
    else if (ink < 0.12) ink = 0.12 - limit(0.12 - ink, 0.09);
    return clamp(ink, 0.03, 0.97);
  });
}

/**
 * Turns a cut-out picture into how much ink each spot wants. The numbers are the same for every picture: one that
 * comes out wrong should be changed itself, not given its own.
 * @param rgba the frame, with the figure cut out.
 */
export function readTones(rgba: Uint8Array, levels?: Levels): Tones {
  const channel = (pixel: number, offset: number) => rgba[pixel * 4 + offset] ?? 0;
  const opacity = plane((pixel) => channel(pixel, 3) / 255);
  const inside = plane((pixel) => (at(opacity, pixel) > 0.5 ? 1 : 0));
  const light = plane((pixel) => {
    const seen = (0.38 * channel(pixel, 0) + 0.46 * channel(pixel, 1) + 0.16 * channel(pixel, 2)) / 255;
    return Math.log2(seen ** 1.6 + 0.022);
  });
  const even = evenOut(light, inside);
  const [darkest, lightest] = levels ?? findLevels(even, opacity);
  const dark = plane((pixel) => {
    const share = clamp((at(even, pixel) - darkest) / (lightest - darkest), 0, 1);
    return at(inside, pixel) * (0.09 + 0.81 * (1 - share) ** 0.85);
  });
  return { ink: bringOutTexture(dark, inside), inside, levels: [darkest, lightest] };
}
