// Register the generated frames at the torso, then reuse a single body.
// Coordinates are in the 300 x 360 working canvas, before the final resize.
export const RIG_WIDTH = 300;
export const RIG_HEIGHT = 360;

export type GazePose = "seated" | "lying";

/** Four channels a pixel, `RIG_WIDTH` by `RIG_HEIGHT`. */
type Drawing = Uint8Array;

/** The left and right edges of the dog on one row. */
type Contour = readonly [number, number];

function between(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value));
}

function smooth(progress: number) {
  return progress * progress * (3 - 2 * progress);
}

function brightness(pixels: Drawing, index: number) {
  const alpha = (pixels[index + 3] ?? 0) / 255;
  const sum = (pixels[index] ?? 0) + (pixels[index + 1] ?? 0) + (pixels[index + 2] ?? 0);
  return (sum / 3) * alpha + 255 * (1 - alpha);
}

/** How badly a drawing moved by this much disagrees with the reference over the torso. */
function mismatch(frame: Drawing, reference: Drawing, pose: GazePose, dx: number, dy: number) {
  const [left, right, top] = pose === "seated" ? [65, 250, 215] : [150, 275, 280];
  let error = 0;
  for (let y = top; y < 326; y += 5) {
    for (let x = left; x < right; x += 5) {
      const sourceX = x - dx;
      const sourceY = y - dy;
      if (sourceX < 0 || sourceX >= RIG_WIDTH || sourceY < 0 || sourceY >= RIG_HEIGHT) continue;
      const wanted = brightness(reference, (y * RIG_WIDTH + x) * 4);
      error += (wanted - brightness(frame, (sourceY * RIG_WIDTH + sourceX) * 4)) ** 2;
    }
  }
  // Prefer the smallest correction when fur texture offers several fits.
  return error + (dx * dx + dy * dy) * 8;
}

function bodyShift(frame: Drawing, reference: Drawing, pose: GazePose): [number, number] {
  let best = Infinity;
  let shift: [number, number] = [0, 0];
  for (let dy = -24; dy <= 24; dy += 2) {
    for (let dx = -24; dx <= 24; dx += 2) {
      const error = mismatch(frame, reference, pose, dx, dy);
      if (error >= best) continue;
      best = error;
      shift = [dx, dy];
    }
  }
  return shift;
}

/**
 * The head owns the jaw and collar, while the bib belongs to the fixed torso.
 * A small curved overlap lets a lowered chin cover that same chest naturally.
 * The motion-data build also reads this mask so it cannot warp the fixed fur.
 */
export function headWeight(x: number, y: number, pose: GazePose, frame: number): number {
  const seated = pose === "seated";
  const row = Math.floor(frame / 7);
  const column = frame % 7;
  const centre = (seated ? 150 : 129) + (column - 3) * (seated ? 18 : 14);
  const jaw =
    Math.max(0, row - 2) *
    Math.max(0, 1 - Math.abs(column - 3) / 2) *
    (seated ? 12 : 6) *
    between((44 - Math.abs(x - centre)) / 20, 0, 1);

  // Preserve the exposed upper bib when looking up. Keep the lying mask
  // inside the torso until below the reference jaw, avoiding a second muzzle.
  const left = seated ? 100 : 100 - between((y - 240) * 2, 0, 30);
  const right = seated ? 204 : 174;
  const chest = between((x - left) / 20, 0, 1) * between((right - x) / 20, 0, 1);
  const cutoff = (seated ? ([144, 156, 168, 176, 176][row] ?? 176) : 256) + jaw;
  const chestWeight = 1 - chest * (1 - between((cutoff - y) / 16, 0, 1));
  if (seated) return Math.min(chestWeight, between((176 + jaw - y) / 16, 0, 1));

  const vertical = between((276 + jaw - y) / 16, 0, 1);
  const back = 220 - Math.max(0, y - 225) * 0.76;
  const horizontal = between((back - x) / 20, 0, 1);
  return Math.min(chestWeight, vertical * horizontal);
}

function rowContours(pixels: Drawing): (Contour | undefined)[] {
  const rows = Array.from({ length: RIG_HEIGHT }, (_, y): Contour => {
    let left = RIG_WIDTH;
    let right = -1;
    for (let x = 0; x < RIG_WIDTH; x += 1) {
      if ((pixels[(y * RIG_WIDTH + x) * 4 + 3] ?? 0) < 24) continue;
      left = Math.min(left, x);
      right = x;
    }
    return [left, right];
  });
  // Individual wisps of fur should not stretch a whole horizontal strip.
  return rows.map((_, y) => {
    const near = rows.slice(Math.max(0, y - 2), y + 3).filter(([left, right]) => right > left);
    if (near.length === 0) return undefined;
    return [
      near.reduce((total, [left]) => total + left, 0) / near.length,
      near.reduce((total, [, right]) => total + right, 0) / near.length,
    ];
  });
}

interface Collar {
  readonly source: Contour | undefined;
  readonly reference: Contour | undefined;
  readonly y: number;
  readonly dx: number;
  readonly pose: GazePose;
  readonly frame: number;
}

/** The scale and offset that take a row of the body to the row of the drawing that fits it. */
function collarTransform({ source, reference, y, dx, pose, frame }: Collar): [number, number] {
  const seated = pose === "seated";
  // Fit the back of the seated neck from just below the eye line; waiting
  // until the lower collar leaves a second shoulder bulge behind the ear.
  const progress = between(seated ? (y - 115) / 69 : (y - 225) / 35, 0, 1);
  if (!source || !reference || !progress) return [1, -dx];
  const amount = smooth(progress);
  const sourceLeft = source[0] + dx;
  // The resting dog's back belongs to its fixed body. Only bring the left
  // neck contour in toward the shoulder, keeping the chest at x=170 pinned.
  const sourceRight = seated ? source[1] + dx : 170;
  // The forward contour still belongs to the muzzle at that height. Keep
  // its projection until below the jaw, which sits lower as the head bows.
  // Fitting both sides from the eye line squeezes a lowered nose inward.
  const column = frame % 7;
  const muzzleStart = [115, 115, 125, 140, 155][Math.floor(frame / 7)] ?? 155;
  const muzzleAmount = smooth(between((y - muzzleStart) / (184 - muzzleStart), 0, 1));
  const leftAmount = seated && column <= 3 ? muzzleAmount : amount;
  const rightAmount = seated && column >= 3 ? muzzleAmount : amount;
  const targetLeft = sourceLeft + (reference[0] - sourceLeft) * leftAmount;
  const targetRight = seated ? sourceRight + (reference[1] - sourceRight) * rightAmount : 170;
  if (targetRight <= targetLeft || sourceRight <= sourceLeft) return [1, -dx];
  const scale = (sourceRight - sourceLeft) / (targetRight - targetLeft);
  return [scale, source[0] - targetLeft * scale];
}

function rigFrame(frame: Drawing, index: number, reference: Drawing, pose: GazePose): Drawing {
  const [dx, dy] = bodyShift(frame, reference, pose);
  const referenceContours = rowContours(reference);
  const sourceContours = rowContours(frame);
  const result = Uint8Array.from(reference);
  for (let y = 0; y < RIG_HEIGHT; y += 1) {
    const sourceY = y - dy;
    const insideY = sourceY >= 0 && sourceY < RIG_HEIGHT;
    const collar = { source: sourceContours[sourceY], reference: referenceContours[y], y, dx, pose, frame: index };
    const [scale, offset] = collarTransform(collar);
    for (let x = 0; x < RIG_WIDTH; x += 1) {
      const weight = headWeight(x, y, pose, index);
      if (!weight) continue;
      const target = (y * RIG_WIDTH + x) * 4;
      const sourceX = pose === "lying" && x >= 170 ? x - dx : x * scale + offset;
      const left = Math.floor(sourceX);
      const fraction = sourceX - left;
      const first = (sourceY * RIG_WIDTH + left) * 4;
      const second = first + 4;
      const firstAlpha = insideY && left >= 0 && left < RIG_WIDTH ? (frame[first + 3] ?? 0) * (1 - fraction) : 0;
      const secondAlpha = insideY && left + 1 >= 0 && left + 1 < RIG_WIDTH ? (frame[second + 3] ?? 0) * fraction : 0;
      const incomingAlpha = (firstAlpha + secondAlpha) * weight;
      const baseAlpha = (reference[target + 3] ?? 0) * (1 - weight);
      const alpha = incomingAlpha + baseAlpha;
      for (let channel = 0; channel < 3; channel += 1) {
        const incoming =
          (firstAlpha ? (frame[first + channel] ?? 0) * firstAlpha : 0) +
          (secondAlpha ? (frame[second + channel] ?? 0) * secondAlpha : 0);
        const base = (reference[target + channel] ?? 0) * baseAlpha;
        result[target + channel] = alpha ? Math.round((incoming * weight + base) / alpha) : 0;
      }
      // Match the collar's geometry before feathering both colour and
      // alpha. Switching straight to the body's alpha cuts a horizontal
      // notch into wider necks; feathering unmatched contours leaves ghosts.
      result[target + 3] = Math.round(alpha);
    }
  }
  return result;
}

/** Puts the head of each drawing onto the one body, so that only the head moves between them. */
export function rigDogFrames(frames: readonly Drawing[], reference: Drawing, pose: GazePose): Drawing[] {
  return frames.map((frame, index) => rigFrame(frame, index, reference, pose));
}
