import { clamp } from "@bradenm/maths/clamp";

import { HALF_HEIGHT, HALF_PIXELS, HALF_WIDTH, HEIGHT, PIXELS, PLACE_STEPS, WIDTH, type Rect } from "./frame";
import { TONE_LEVELS, type PropDots, type StorySheet } from "./story-sheet";

/** How much ink each spot wants, from 0 to 255. */
export interface TonePictures {
  body: Uint8Array;
  /** The same picture with the mouth open, for the part of the frame where that changes anything. */
  mouth?: { readonly tone: Uint8Array; readonly rect: Rect } | undefined;
}

/** The crowds that are drawn, in this order. The first two wander; the last two are carried whole. */
export type Counts = readonly [body: number, sleeve: number, spoon: number, scoop: number];

export interface GrownDots {
  counts: Counts;
  /** One `DOT_BYTES` record for each dot: x and y in quarter pixels, then its turn and its two tones. */
  dots: Uint8Array<ArrayBuffer>;
  /** What a dot reads when it has wandered: tone, tone with the mouth open, and whether the body is there. */
  picture: Uint8Array<ArrayBuffer>;
  /** Half-size outlines, one to a channel: arm, spoon, body, scoop. */
  shapes: Uint8Array<ArrayBuffer>;
}

export const DOT_BYTES = 8;

const MOST_DOTS = 300_000;
const SEED = 77_003;
/** Times every dot moves to the middle of the patch it answers for. More is more even, and too even looks printed. */
const SETTLE_TURNS = 2;
/** How dark the dots are made that wait where an arm will cross bare paper. They show nothing until it does. */
const SLEEVE_TONE = 90;
/** The settling looks for a pixel's nearest dot in cells of this size, going out by at most `REACH` of them. */
const CELL = 2.2;
const REACH = 5;
const CELLS_ACROSS = Math.ceil(WIDTH / CELL) + 1;
const CELLS_DOWN = Math.ceil(HEIGHT / CELL) + 1;

interface Inks {
  shut: Float32Array;
  open: Float32Array;
  /** Dots wanted for each pixel. */
  density: Float32Array;
}

interface Crowd {
  x: Float32Array;
  y: Float32Array;
  count: number;
}

function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

/** A half-size outline read between its samples, so its edge is not a staircase. */
function outlineAt(shape: Uint8Array, x: number, y: number) {
  const across = (x - 0.5) / 2;
  const down = (y - 0.5) / 2;
  const left = Math.max(0, Math.floor(across));
  const top = Math.max(0, Math.floor(down));
  const right = Math.min(HALF_WIDTH - 1, left + 1);
  const bottom = Math.min(HALF_HEIGHT - 1, top + 1);
  const u = Math.max(0, across - left);
  const v = Math.max(0, down - top);
  const read = (column: number, row: number) => shape[row * HALF_WIDTH + column] ?? 0;
  return (
    (read(left, top) * (1 - u) + read(right, top) * u) * (1 - v) +
    (read(left, bottom) * (1 - u) + read(right, bottom) * u) * v
  );
}

/** How many dots of the size a tone is drawn at it takes to cover that much of the paper. */
function densityByTone() {
  return Float32Array.from({ length: 1025 }, (_, step) => {
    const tone = step / 1024;
    const radius = 0.6 * (0.6 + tone ** 1.3);
    return (-Math.log(1 - 0.96 * tone) * 0.86) / (Math.PI * radius * radius);
  });
}

function readInks({ body, mouth }: TonePictures, outline: Uint8Array): Inks {
  const shut = new Float32Array(PIXELS);
  const open = new Float32Array(PIXELS);
  const density = new Float32Array(PIXELS);
  const densities = densityByTone();
  const [left, top, width, height] = mouth?.rect ?? [0, 0, 0, 0];
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const at = y * WIDTH + x;
      const half = (y >> 1) * HALF_WIDTH + (x >> 1);
      const inside = outline[half] ?? 0;
      const byEdge =
        y < 2 ||
        x < 2 ||
        y > HEIGHT - 3 ||
        x > WIDTH - 3 ||
        outline[half - 1] !== inside ||
        outline[half + 1] !== inside ||
        outline[half - HALF_WIDTH] !== inside ||
        outline[half + HALF_WIDTH] !== inside;
      if (byEdge ? outlineAt(outline, x, y) < 0.5 : !inside) continue;
      const still = body[at] ?? 0;
      const moved =
        mouth && x >= left && y >= top && x < left + width && y < top + height
          ? (mouth.tone[(y - top) * width + x - left] ?? 0)
          : still;
      const a = clamp(still / 255, 0.004, 0.97);
      const b = clamp(moved / 255, 0.004, 0.97);
      shut[at] = a;
      open[at] = b;
      density[at] = densities[Math.floor(Math.max(a, (a + b) / 2) * 1024)] ?? 0;
    }
  }
  return { shut, open, density };
}

function owe(row: Float32Array, at: number, share: number) {
  row[at] = (row[at] ?? 0) + share;
}

/** Puts dots down row by row, there and back, carrying what each pixel was owed or overpaid on to the next. */
function scatter(density: Float32Array, random: () => number): Crowd {
  const x = new Float32Array(MOST_DOTS);
  const y = new Float32Array(MOST_DOTS);
  let count = 0;
  let owed = new Float32Array(WIDTH + 2);
  let next = new Float32Array(WIDTH + 2);
  for (let row = 0; row < HEIGHT; row += 1) {
    const step = row % 2 === 0 ? 1 : -1;
    next.fill(0);
    for (let index = 0; index < WIDTH; index += 1) {
      const column = step > 0 ? index : WIDTH - 1 - index;
      const wanted = density[row * WIDTH + column] ?? 0;
      if (wanted === 0) continue;
      const total = wanted + (owed[column + 1] ?? 0);
      const placed = total > 0.5 + (random() - 0.5) * 0.5 ? 1 : 0;
      if (placed && count < MOST_DOTS) {
        x[count] = column + random();
        y[count] = row + random();
        count += 1;
      }
      const over = total - placed;
      owe(owed, column + 1 + step, over * 0.4375);
      owe(next, column + 1 - step, over * 0.1875);
      owe(next, column + 1, over * 0.3125);
      owe(next, column + 1 + step, over * 0.0625);
    }
    [owed, next] = [next, owed];
  }
  return { x, y, count };
}

/**
 * Moves every dot to the middle of the ink it is nearest to, which evens the crowd out without lining it up.
 * This is nearly all the time that growing takes, so it is written for speed: dots are sorted by cell, a whole
 * row of cells is one run in memory, and each pixel starts from its neighbour's answer.
 */
function settle(crowd: Crowd, density: Float32Array) {
  const { x, y, count } = crowd;
  const starts = new Int32Array(CELLS_ACROSS * CELLS_DOWN + 1);
  const cellOf = new Int32Array(count);
  for (let dot = 0; dot < count; dot += 1) {
    const cell = Math.floor((y[dot] ?? 0) / CELL) * CELLS_ACROSS + Math.floor((x[dot] ?? 0) / CELL);
    cellOf[dot] = cell;
    starts[cell + 1] = (starts[cell + 1] ?? 0) + 1;
  }
  for (let cell = 1; cell < starts.length; cell += 1) starts[cell] = (starts[cell] ?? 0) + (starts[cell - 1] ?? 0);
  const free = starts.slice();
  const sortedX = new Float32Array(count);
  const sortedY = new Float32Array(count);
  for (let dot = 0; dot < count; dot += 1) {
    const cell = cellOf[dot] ?? 0;
    const at = free[cell] ?? 0;
    free[cell] = at + 1;
    sortedX[at] = x[dot] ?? 0;
    sortedY[at] = y[dot] ?? 0;
  }

  const weight = new Float32Array(count);
  const sumX = new Float32Array(count);
  const sumY = new Float32Array(count);
  let nearest: number;
  let distance = Infinity;
  const search = (from: number, to: number, centreX: number, centreY: number) => {
    for (let dot = from; dot < to; dot += 1) {
      const across = (sortedX[dot] ?? 0) - centreX;
      const down = (sortedY[dot] ?? 0) - centreY;
      const squared = across * across + down * down;
      if (squared < distance) {
        distance = squared;
        nearest = dot;
      }
    }
  };
  for (let row = 0; row < HEIGHT; row += 1) {
    const centreY = row + 0.5;
    const cellY = Math.floor(centreY / CELL);
    nearest = -1;
    for (let column = 0; column < WIDTH; column += 1) {
      const wanted = density[row * WIDTH + column] ?? 0;
      if (wanted === 0) {
        nearest = -1;
        continue;
      }
      const centreX = column + 0.5;
      const cellX = Math.floor(centreX / CELL);
      distance = Infinity;
      if (nearest >= 0) search(nearest, nearest + 1, centreX, centreY);
      for (let ring = 1; ring <= REACH; ring += 1) {
        const left = Math.max(0, cellX - ring);
        const right = Math.min(CELLS_ACROSS - 1, cellX + ring);
        const top = Math.max(0, cellY - ring);
        const bottom = Math.min(CELLS_DOWN - 1, cellY + ring);
        for (let line = top; line <= bottom; line += 1) {
          const start = line * CELLS_ACROSS;
          if (ring === 1 || line === cellY - ring || line === cellY + ring) {
            search(starts[start + left] ?? 0, starts[start + right + 1] ?? 0, centreX, centreY);
          } else {
            // The middle of the ring was searched already.
            search(starts[start + left] ?? 0, starts[start + left + 1] ?? 0, centreX, centreY);
            search(starts[start + right] ?? 0, starts[start + right + 1] ?? 0, centreX, centreY);
          }
        }
        if (distance < (ring * CELL) ** 2) break;
      }
      if (nearest < 0) continue;
      weight[nearest] = (weight[nearest] ?? 0) + wanted;
      sumX[nearest] = (sumX[nearest] ?? 0) + wanted * centreX;
      sumY[nearest] = (sumY[nearest] ?? 0) + wanted * centreY;
    }
  }
  for (let dot = 0; dot < count; dot += 1) {
    const total = weight[dot] ?? 0;
    x[dot] = total > 0 ? (sumX[dot] ?? 0) / total : (sortedX[dot] ?? 0);
    y[dot] = total > 0 ? (sumY[dot] ?? 0) / total : (sortedY[dot] ?? 0);
  }
}

/** Adds up a 5 by 5 square around every sample, in place. */
function spread(values: Float32Array) {
  const rows = new Float32Array(HALF_PIXELS);
  for (let y = 0; y < HALF_HEIGHT; y += 1) {
    let sum = 0;
    for (let x = 0; x < HALF_WIDTH + 2; x += 1) {
      if (x < HALF_WIDTH) sum += values[y * HALF_WIDTH + x] ?? 0;
      if (x > 4) sum -= values[y * HALF_WIDTH + x - 5] ?? 0;
      if (x > 1) rows[y * HALF_WIDTH + x - 2] = sum;
    }
  }
  const sums = new Float32Array(HALF_WIDTH);
  for (let y = 0; y < HALF_HEIGHT + 2; y += 1) {
    for (let x = 0; x < HALF_WIDTH; x += 1) {
      let sum = sums[x] ?? 0;
      if (y < HALF_HEIGHT) sum += rows[y * HALF_WIDTH + x] ?? 0;
      if (y > 4) sum -= rows[(y - 5) * HALF_WIDTH + x] ?? 0;
      sums[x] = sum;
      if (y > 1) values[(y - 2) * HALF_WIDTH + x] = sum;
    }
  }
}

/** Which way hair or cloth runs at a spot: 0 where it runs nowhere, or 1 to 8 for the way a dot there should lie. */
function readGrain(ink: Float32Array): (x: number, y: number) => number {
  const small = new Float32Array(HALF_PIXELS);
  for (let y = 0; y < HALF_HEIGHT; y += 1) {
    for (let x = 0; x < HALF_WIDTH; x += 1) {
      const at = y * 2 * WIDTH + x * 2;
      small[y * HALF_WIDTH + x] =
        ((ink[at] ?? 0) + (ink[at + 1] ?? 0) + (ink[at + WIDTH] ?? 0) + (ink[at + WIDTH + 1] ?? 0)) / 4;
    }
  }
  const across = new Float32Array(HALF_PIXELS);
  const both = new Float32Array(HALF_PIXELS);
  const down = new Float32Array(HALF_PIXELS);
  for (let y = 1; y < HALF_HEIGHT - 1; y += 1) {
    for (let x = 1; x < HALF_WIDTH - 1; x += 1) {
      const at = y * HALF_WIDTH + x;
      const left = small[at - 1] ?? 0;
      const right = small[at + 1] ?? 0;
      const above = small[at - HALF_WIDTH] ?? 0;
      const below = small[at + HALF_WIDTH] ?? 0;
      if (!left || !right || !above || !below) continue;
      across[at] = (right - left) ** 2;
      both[at] = (right - left) * (below - above);
      down[at] = (below - above) ** 2;
    }
  }
  spread(across);
  spread(both);
  spread(down);
  return (x, y) => {
    const at = (y >> 1) * HALF_WIDTH + (x >> 1);
    const straight = (across[at] ?? 0) - (down[at] ?? 0);
    const slanted = 2 * (both[at] ?? 0);
    const strength = (across[at] ?? 0) + (down[at] ?? 0);
    if (strength <= 0.02 || Math.hypot(straight, slanted) <= 0.5 * strength) return 0;
    const angle = Math.atan2(slanted, straight) / 2 + Math.PI / 2 + Math.PI;
    return 1 + (Math.round((angle / Math.PI) * 8) & 7);
  };
}

/** Nudges each dot off its even spacing, more where they are sparse, so no pattern shows. */
function loosen(crowd: Crowd, { shut, open, density }: Inks, random: () => number) {
  const { x, y } = crowd;
  let kept = 0;
  for (let dot = 0; dot < crowd.count; dot += 1) {
    const fromX = x[dot] ?? 0;
    const fromY = y[dot] ?? 0;
    const at = Math.floor(fromY) * WIDTH + Math.floor(fromX);
    const still = shut[at] ?? 0;
    const tone = Math.max(still, (still + (open[at] ?? 0)) / 2);
    const spacing = Math.min(2.4, 0.56 / Math.sqrt(Math.max(0.02, density[at] ?? 0)));
    const distance = 0.2 * (1.15 - 0.75 * tone) * spacing * Math.sqrt(-2 * Math.log(1 - random() * 0.95));
    const angle = random() * Math.PI * 2;
    const toX = clamp(fromX + distance * Math.cos(angle), 0, WIDTH - 0.3);
    const toY = clamp(fromY + distance * Math.sin(angle), 0, HEIGHT - 0.3);
    if (!shut[Math.floor(toY) * WIDTH + Math.floor(toX)]) continue;
    x[kept] = toX;
    y[kept] = toY;
    kept += 1;
  }
  crowd.count = kept;
}

/** Even dots wherever an arm will cross bare paper. */
function sleeveInks(sleeve: Uint8Array): Inks {
  const tone = new Float32Array(PIXELS);
  const density = new Float32Array(PIXELS);
  const wanted = densityByTone()[Math.floor((SLEEVE_TONE / 255) * 1024)] ?? 0;
  for (let at = 0; at < PIXELS; at += 1) {
    const half = (Math.floor(at / WIDTH) >> 1) * HALF_WIDTH + ((at % WIDTH) >> 1);
    if (!sleeve[half]) continue;
    tone[at] = SLEEVE_TONE / 255;
    density[at] = wanted;
  }
  return { shut: tone, open: tone, density };
}

/** Writes dots one after another as the graphics card will read them. */
function dotWriter(total: number) {
  const dots = new Uint8Array(total * DOT_BYTES);
  const places = new Uint16Array(dots.buffer);
  let next = 0;
  const write = (x: number, y: number, turn: number, shut: number, open = shut) => {
    places[next * 4] = x;
    places[next * 4 + 1] = y;
    dots[next * DOT_BYTES + 4] = turn;
    dots[next * DOT_BYTES + 5] = shut;
    dots[next * DOT_BYTES + 6] = open;
    next += 1;
  };
  const writeProp = (prop: PropDots) => {
    for (let dot = 0; dot < prop.x.length; dot += 1) {
      const tone = ((prop.tone[dot] ?? 0) / TONE_LEVELS) * 255;
      write(prop.x[dot] ?? 0, prop.y[dot] ?? 0, prop.turn[dot] ?? 0, tone);
    }
  };
  return { dots, write, writeProp };
}

function pictureOf({ shut, open }: Inks) {
  const picture = new Uint8Array(PIXELS * 4);
  for (let at = 0; at < PIXELS; at += 1) {
    const tone = shut[at] ?? 0;
    if (tone === 0) continue;
    picture[at * 4] = tone * 255;
    picture[at * 4 + 1] = (open[at] ?? 0) * 255;
    picture[at * 4 + 2] = 255;
  }
  return picture;
}

function shapesOf({ arm, spoon, body, scoop }: StorySheet["shapes"]) {
  const shapes = new Uint8Array(HALF_PIXELS * 4);
  for (const [channel, shape] of [arm, spoon, body, scoop].entries()) {
    for (let at = 0; at < HALF_PIXELS; at += 1) shapes[at * 4 + channel] = (shape[at] ?? 0) * 255;
  }
  return shapes;
}

/** Works a crowd of dots out from the tone pictures: scattered by how much ink each spot wants, then settled. */
export function growDots(pictures: TonePictures, sheet: StorySheet, settleTurns: number = SETTLE_TURNS): GrownDots {
  const random = seededRandom(SEED);
  const settled = (inks: Inks) => {
    const crowd = scatter(inks.density, random);
    for (let turn = 0; turn < settleTurns; turn += 1) settle(crowd, inks.density);
    loosen(crowd, inks, random);
    return crowd;
  };
  const inks = readInks(pictures, sheet.shapes.body);
  const crowd = settled(inks);
  const grainAt = readGrain(inks.shut);
  const sleeve = settled(sleeveInks(sheet.shapes.sleeve));

  const counts: Counts = [crowd.count, sleeve.count, sheet.spoon.x.length, sheet.scoop.x.length];
  const { dots, write, writeProp } = dotWriter(counts.reduce((sum, count) => sum + count, 0));
  for (let dot = 0; dot < crowd.count; dot += 1) {
    const x = crowd.x[dot] ?? 0;
    const y = crowd.y[dot] ?? 0;
    const at = Math.floor(y) * WIDTH + Math.floor(x);
    write(x * PLACE_STEPS, y * PLACE_STEPS, grainAt(x, y), (inks.shut[at] ?? 0) * 255, (inks.open[at] ?? 0) * 255);
  }
  for (let dot = 0; dot < sleeve.count; dot += 1) {
    write((sleeve.x[dot] ?? 0) * PLACE_STEPS, (sleeve.y[dot] ?? 0) * PLACE_STEPS, 0, SLEEVE_TONE);
  }
  writeProp(sheet.spoon);
  writeProp(sheet.scoop);
  return { counts, dots, picture: pictureOf(inks), shapes: shapesOf(sheet.shapes) };
}
