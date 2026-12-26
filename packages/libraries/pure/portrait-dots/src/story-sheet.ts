import { HALF_HEIGHT, HALF_PIXELS, HALF_WIDTH, HEIGHT, PIXELS, PLACE_STEPS, WIDTH } from "./frame";
import { codeNumber, evenOdds, RangeReader, RangeWriter, type BitCoder } from "./range-coder";

/** Numbers in one key of the motion: twelve points for the arm's bends, then the spoon's place, turn and size. */
export const MOTION_FIELDS = 28;
export const TONE_LEVELS = 31;

const SHAPES = ["arm", "spoon", "scoop", "body", "sleeve"] as const;
export type ShapeName = (typeof SHAPES)[number];

/** The dots of something carried about whole. Places are in quarter pixels, sorted by 8px block, then row. */
export interface PropDots {
  x: Uint16Array;
  y: Uint16Array;
  /** 0 for a round dot, or 1 to 8 for the way a long one lies. */
  turn: Uint8Array;
  /** 0 to `TONE_LEVELS`. */
  tone: Uint8Array;
}

/** What the tone pictures cannot say: the outlines, how things move, and the dots of what is carried. */
export interface StorySheet {
  /** `MOTION_FIELDS` numbers for each key, evenly spaced through the story. Empty when nothing moves. */
  motion: Int16Array;
  /** Half-size outlines, 1 inside. The sleeve is where an arm crosses bare paper, which needs dots of its own. */
  shapes: Record<ShapeName, Uint8Array>;
  spoon: PropDots;
  scoop: PropDots;
}

const BLOCK = 8;
const BLOCKS_ACROSS = WIDTH / BLOCK;
const BLOCKS_DOWN = HEIGHT / BLOCK;
const MOST_PER_PIXEL = 7;
/** Where a dot's tone is guessed from: the pixels just before it. */
const BEFORE = [1, WIDTH, WIDTH - 1, WIDTH + 1, 2, WIDTH * 2] as const;

const propDots = (count: number): PropDots => ({
  x: new Uint16Array(count),
  y: new Uint16Array(count),
  turn: new Uint8Array(count),
  tone: new Uint8Array(count),
});

const blankShape = () => new Uint8Array(HALF_PIXELS);

export function emptySheet(): StorySheet {
  return {
    motion: new Int16Array(0),
    shapes: { arm: blankShape(), spoon: blankShape(), scoop: blankShape(), body: blankShape(), sleeve: blankShape() },
    spoon: propDots(0),
    scoop: propDots(0),
  };
}

/** Each number is coded as its distance from where its last two keys were heading. */
function codeMotion(coder: BitCoder, motion: Int16Array) {
  const sizes = evenOdds(MOTION_FIELDS * 20);
  const digits = evenOdds(16 * 16);
  const keys = motion.length / MOTION_FIELDS;
  for (let field = 0; field < MOTION_FIELDS; field += 1) {
    for (let key = 0; key < keys; key += 1) {
      const at = key * MOTION_FIELDS + field;
      const last = key > 0 ? (motion[at - MOTION_FIELDS] ?? 0) : 0;
      const guess = 2 * last - (key > 1 ? (motion[at - MOTION_FIELDS * 2] ?? 0) : last);
      const off = (motion[at] ?? 0) - guess;
      // Folded so that small steps either way are small numbers, and never zero.
      const folded = (off > 0 ? 2 * off - 1 : -2 * off) + 1;
      let length = 0;
      while (coder.bit(sizes, field * 20 + length, folded >= 2 << length ? 1 : 0)) length += 1;
      let value = 1;
      for (let place = length - 1; place >= 0; place -= 1) {
        value = value * 2 + coder.bit(digits, length * 16 + place, (folded >> place) & 1);
      }
      value -= 1;
      motion[at] = guess + (value & 1 ? (value + 1) / 2 : -value / 2);
    }
  }
}

/** Each pixel is predicted by the eight before it, so only the outline costs anything. */
function codeShape(coder: BitCoder, shape: Uint8Array) {
  const inside = evenOdds(256);
  const blank = evenOdds(2);
  let wasBlank = 1;
  for (let y = 0; y < HALF_HEIGHT; y += 1) {
    const row = y * HALF_WIDTH;
    wasBlank = coder.bit(blank, wasBlank, shape.subarray(row, row + HALF_WIDTH).includes(1) ? 0 : 1);
    if (wasBlank) continue;
    for (let x = 0; x < HALF_WIDTH; x += 1) {
      const at = row + x;
      const seen = (back: number, within: boolean) => (within ? (shape[at - back] ?? 0) : 0);
      const around =
        seen(1, x > 0) |
        (seen(2, x > 1) << 1) |
        (seen(HALF_WIDTH, y > 0) << 2) |
        (seen(HALF_WIDTH + 1, y > 0 && x > 0) << 3) |
        (seen(HALF_WIDTH - 1, y > 0 && x < HALF_WIDTH - 1) << 4) |
        (seen(HALF_WIDTH * 2, y > 1) << 5) |
        (seen(HALF_WIDTH + 2, y > 0 && x > 1) << 6) |
        (seen(HALF_WIDTH - 2, y > 0 && x < HALF_WIDTH - 2) << 7);
      shape[at] = coder.bit(inside, around, shape[at] ?? 0);
    }
  }
}

/** Walks the frame block by block, saying at each pixel how many dots it holds and what each is like. */
function codeProp(coder: BitCoder, dots: PropDots) {
  const total = dots.x.length;
  const busy = evenOdds(4);
  const more = evenOdds(9 * 3);
  const tones = evenOdds(32 * 32);
  const turns = evenOdds(9 * 16);
  const perPixel = new Uint8Array(PIXELS);
  const toneAt = new Uint8Array(PIXELS).fill(255);
  const full = new Uint8Array(BLOCKS_ACROSS * BLOCKS_DOWN);
  let dot = 0;
  let lastTone = 16;
  let lastTurn = 0;

  const codeDot = (x: number, y: number) => {
    const across = dots.x[dot] ?? 0;
    const down = dots.y[dot] ?? 0;
    const within = coder.raw(4, (across % PLACE_STEPS) + (down % PLACE_STEPS) * PLACE_STEPS);
    dots.x[dot] = x * PLACE_STEPS + (within % PLACE_STEPS);
    dots.y[dot] = y * PLACE_STEPS + Math.floor(within / PLACE_STEPS);
    const at = y * WIDTH + x;
    let sum = 0;
    let known = 0;
    for (const back of BEFORE) {
      const tone = at >= back ? (toneAt[at - back] ?? 255) : 255;
      if (tone === 255) continue;
      sum += tone;
      known += 1;
    }
    const guess = known > 0 ? Math.round(sum / known) : lastTone;
    lastTone = codeNumber(coder, tones, guess * 32, 5, dots.tone[dot] ?? 0);
    dots.tone[dot] = lastTone;
    toneAt[at] = lastTone;
    const turn = dots.turn[dot] ?? 0;
    const long = coder.bit(turns, lastTurn * 16, turn > 0 ? 1 : 0);
    lastTurn = long ? 1 + codeNumber(coder, turns, lastTurn * 16 + 1, 3, turn - 1) : 0;
    dots.turn[dot] = lastTurn;
    dot += 1;
  };

  const codePixel = (x: number, y: number) => {
    const at = y * WIDTH + x;
    const left = x > 0 ? Math.min(2, perPixel[at - 1] ?? 0) : 0;
    const above = y > 0 ? Math.min(2, perPixel[at - WIDTH] ?? 0) : 0;
    let held = 0;
    while (held < MOST_PER_PIXEL) {
      const here =
        dot < total &&
        Math.floor((dots.x[dot] ?? 0) / PLACE_STEPS) === x &&
        Math.floor((dots.y[dot] ?? 0) / PLACE_STEPS) === y;
      if (!coder.bit(more, (left * 3 + above) * 3 + Math.min(2, held), here ? 1 : 0)) break;
      held += 1;
      codeDot(x, y);
    }
    perPixel[at] = held;
  };

  for (let block = 0; block < full.length; block += 1) {
    const across = block % BLOCKS_ACROSS;
    const down = Math.floor(block / BLOCKS_ACROSS);
    const here =
      dot < total &&
      Math.floor((dots.x[dot] ?? 0) / PLACE_STEPS / BLOCK) === across &&
      Math.floor((dots.y[dot] ?? 0) / PLACE_STEPS / BLOCK) === down;
    const around = (across > 0 ? (full[block - 1] ?? 0) : 0) + (down > 0 ? 2 * (full[block - BLOCKS_ACROSS] ?? 0) : 0);
    const holds = coder.bit(busy, around, here ? 1 : 0);
    full[block] = holds;
    if (!holds) continue;
    for (let y = down * BLOCK; y < (down + 1) * BLOCK; y += 1) {
      for (let x = across * BLOCK; x < (across + 1) * BLOCK; x += 1) codePixel(x, y);
    }
  }
}

/** The whole file, in order. Writing and reading both follow this, so the two cannot disagree. */
function codeSheet(coder: BitCoder, sheet: StorySheet) {
  const keys = coder.raw(8, sheet.motion.length / MOTION_FIELDS);
  if (sheet.motion.length !== keys * MOTION_FIELDS) sheet.motion = new Int16Array(keys * MOTION_FIELDS);
  codeMotion(coder, sheet.motion);
  for (const name of SHAPES) codeShape(coder, sheet.shapes[name]);
  for (const name of ["spoon", "scoop"] as const) {
    const count = coder.raw(16, sheet[name].x.length);
    if (sheet[name].x.length !== count) sheet[name] = propDots(count);
    codeProp(coder, sheet[name]);
  }
}

export function writeSheet(sheet: StorySheet): Uint8Array {
  const coder = new RangeWriter();
  codeSheet(coder, sheet);
  return coder.finish();
}

export function readSheet(bytes: Uint8Array): StorySheet {
  const sheet = emptySheet();
  codeSheet(new RangeReader(bytes), sheet);
  return sheet;
}
