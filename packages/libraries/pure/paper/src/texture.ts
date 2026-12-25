import { periodicFbm2 } from "./noise";

/*
 * A seamless sheet of cotton stock, the ground the whole site sits on.
 *
 * The sheet is even. What tells the eye it is paper is the surface close up: a
 * fine tooth under raking light, and a few long fibres pressed into it. Anything
 * larger than a couple of millimetres (clouds, stains, specks) reads as dirt on
 * a screen and gives away the repeat, so there is only a trace of it here.
 *
 * Pure maths. The Astro build encodes it to an image and nothing here ever runs
 * in the browser.
 */

/** The tile's repeat in CSS px. */
export const paperSheetTileSize = 320;

/** Baked at two pixels per CSS px, so the tooth stays crisp on dense displays. */
export const paperSheetPixelSize: number = paperSheetTileSize * 2;

const toothWeight = 1;
const formationWeight = 0.28;
const fibreWeight = 0.3;

/** Distance from white, in 8-bit levels: where the sheet rests, how far it strays, its floor. */
const restingDepth = 1.6;
const reliefDepth = 1.25;
const deepest = 6;

function hashCell(x: number, y: number, seed: number) {
  let hash = Math.imul(x, 0x27d4_eb2d) ^ Math.imul(y, 0x1656_67b1) ^ Math.imul(seed, 0x9e37_79b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85eb_ca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2_ae35);

  return ((hash ^ (hash >>> 16)) >>> 0) / 0xffff_ffff;
}

/** One octave of periodic value noise, signed. */
function band(u: number, v: number, cyclesX: number, cyclesY: number, seed: number) {
  return periodicFbm2(u * cyclesX, v * cyclesY, 1, cyclesX, cyclesY, seed) * 2 - 1;
}

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));

  return t * t * (3 - 2 * t);
};

function sigma(values: Float32Array) {
  let sum = 0;
  let sumSquares = 0;

  for (const value of values) {
    sum += value;
    sumSquares += value * value;
  }

  const mean = sum / values.length;

  return Math.sqrt(Math.max(1e-12, sumSquares / values.length - mean * mean));
}

/**
 * Fibre ridges: thin filaments where two stretched worley features compete
 * (F2 - F1 near zero), on 6:1 vertical cells so every strand agrees with
 * the sheet's grain direction, masked down to sparse patches.
 */
const fibreCellsX = 48;
const fibreCellsY = 8;

function fibreRidge(u: number, v: number) {
  const pointX = u * fibreCellsX;
  const pointY = v * fibreCellsY;
  const cellX = Math.floor(pointX);
  const cellY = Math.floor(pointY);
  let nearest = Number.POSITIVE_INFINITY;
  let second = Number.POSITIVE_INFINITY;
  let nearestHash = 0;

  for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
    for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
      const gridX = cellX + offsetX;
      const gridY = cellY + offsetY;
      const wrappedX = ((gridX % fibreCellsX) + fibreCellsX) % fibreCellsX;
      const wrappedY = ((gridY % fibreCellsY) + fibreCellsY) % fibreCellsY;
      const featureX = gridX + hashCell(wrappedX, wrappedY, 271);
      const featureY = gridY + hashCell(wrappedX, wrappedY, 1249);
      const deltaX = featureX - pointX;
      const deltaY = featureY - pointY;
      const distance = Math.hypot(deltaX, deltaY);

      if (distance < nearest) {
        second = nearest;
        nearest = distance;
        nearestHash = hashCell(wrappedX, wrappedY, 3271);
      } else if (distance < second) {
        second = distance;
      }
    }
  }

  const ridge = smoothstep(0.06, 0, second - nearest);
  const mask = smoothstep(0.55, 0.65, periodicFbm2(u * 5, v * 5, 2, 5, 5, 1663));
  const sign = nearestHash < 0.5 ? -1 : 1;

  return sign * ridge * mask;
}

/** The seamless sheet as straight RGBA pixels, paperSheetPixelSize square. */
export function renderPaperSheet(): Uint8ClampedArray<ArrayBuffer> {
  const size = paperSheetPixelSize;
  const count = size * size;
  const tooth = new Float32Array(count);
  const formation = new Float32Array(count);
  const fibre = new Float32Array(count);
  const texel = 1 / size;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const u = x / size;
      const v = y / size;
      // The slope of a fine height field facing one lamp, not symmetric static.
      const here = periodicFbm2(u * 128, v * 104, 2, 128, 104, 331);
      const lit = periodicFbm2((u - texel) * 128, (v - texel) * 104, 2, 128, 104, 331);
      tooth[index] = lit - here;
      formation[index] = band(u, v, 26, 21, 47) + 0.5 * band(u, v, 52, 43, 149);
      fibre[index] = fibreRidge(u, v);
    }
  }

  const layers = [
    { values: tooth, scale: toothWeight / sigma(tooth) },
    { values: formation, scale: formationWeight / sigma(formation) },
    { values: fibre, scale: fibreWeight / sigma(fibre) },
  ];
  const pixels = new Uint8ClampedArray(count * 4);

  for (let index = 0; index < count; index += 1) {
    let relief = 0;
    for (const { values, scale } of layers) relief += (values[index] ?? 0) * scale;
    // Dither before rounding: a field this shallow would otherwise band.
    const dither = hashCell(index % size, Math.floor(index / size), 5) - 0.5;
    const depth = Math.min(deepest, Math.max(0, restingDepth - relief * reliefDepth + dither));
    pixels.fill(Math.round(255 - depth), index * 4, index * 4 + 3);
    pixels[index * 4 + 3] = 255;
  }

  return pixels;
}
