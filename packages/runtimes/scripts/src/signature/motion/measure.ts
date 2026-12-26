import { headWeight, type GazePose } from "@bradenm/signature/dog-rig";

import { at, blur, clamp, roundHalfEven, type Grid } from "./grid";
import {
  COLUMNS,
  DIRECTIONS,
  FRAME,
  largestStretch,
  limitMovement,
  smallestArea,
  STEP,
  toMillionths,
  VERTICES,
  type Movement,
  type Regularization,
} from "./mesh";
import { measureFlow } from "./optical-flow";

export const UNITS_PER_PIXEL = 16;
export const SMOOTHING = 1.8;
export const STRETCH_ALLOWED = 0.35;
/** The height below which nothing moves as the body lowers, and the distance over which that sets in. */
const GROUND = { top: 170, fade: 20 };

/** How far one drawing's vertices move towards each of its neighbours, in sixteenths of a pixel. */
export interface MeasuredFrame {
  readonly movement: Int16Array;
  readonly metrics: Regularization & {
    readonly scale: number;
    readonly maximumNorm: number;
    readonly minimumAreaRatio: number;
  };
}

/**
 * How much of each vertex belongs to the head. A vertex moves everything up to a square away, so it stays
 * still when any of that belongs to the chest. It is the mask the drawings themselves are put together with.
 */
export function headOwnership(pose: GazePose, frame: number): number[] {
  return Array.from({ length: VERTICES }, (_, vertex) => {
    let weight = 1;
    for (let dy = -STEP; dy <= STEP && weight; dy += 1) {
      for (let dx = -STEP; dx <= STEP && weight; dx += 1) {
        const x = (vertex % COLUMNS) * STEP + dx;
        const y = Math.floor(vertex / COLUMNS) * STEP + dy;
        weight = Math.min(weight, headWeight(x * 2, y * 2, pose, frame));
      }
    }
    return weight;
  });
}

/** How far each vertex moves from one drawing to the next, by at most `limit` pixels. */
function measureVertices(source: Grid, target: Grid, limit: number, weight: (vertex: number, y: number) => number) {
  const flow = measureFlow(source, target);
  // Follow facial shapes rather than every individual tuft of fur.
  const across = blur(flow.x, SMOOTHING);
  const down = blur(flow.y, SMOOTHING);
  return Array.from({ length: VERTICES }, (_, vertex) => {
    const x = (vertex % COLUMNS) * STEP;
    const y = Math.floor(vertex / COLUMNS) * STEP;
    // The mesh reaches one pixel past the drawing, where there is nothing to move.
    if (x >= FRAME.width || y >= FRAME.height) return [0, 0];
    const moved = [at(across.data, y * FRAME.width + x), at(down.data, y * FRAME.width + x)] as const;
    const scale = Math.min(1, limit / Math.max(Math.hypot(...moved), 1e-9)) * weight(vertex, y);
    return moved.map((value) => value * scale);
  }).flat();
}

function toUnits(movement: Movement, scale: number) {
  return Int16Array.from(movement, (value) => roundHalfEven(value * scale * UNITS_PER_PIXEL));
}

/** Limits the stretch, and rounds to what the website reads without letting the rounding undo that. */
function finish(measured: number[][]): MeasuredFrame {
  const directions = measured.length;
  const [limited, regularization] = limitMovement(Float64Array.from(measured.flat()), directions);
  let scale = Math.min(1, 0.34 / Math.max(largestStretch(limited, directions), 1e-9));
  for (;;) {
    const units = toUnits(limited, scale);
    const decoded: Movement = Float64Array.from(units, (value) => value / UNITS_PER_PIXEL);
    const maximum = largestStretch(decoded, directions);
    if (maximum > STRETCH_ALLOWED) {
      scale *= 0.98;
      continue;
    }
    const minimum = smallestArea(decoded, directions);
    if (minimum <= 0) throw new Error("A measured movement folds the mesh over");
    const metrics = {
      scale: toMillionths(scale),
      maximumNorm: toMillionths(maximum),
      minimumAreaRatio: toMillionths(minimum),
      ...regularization,
    };
    return { movement: units, metrics };
  }
}

const STILL = Array.from({ length: VERTICES * 2 }, () => 0);

/** The movement from one angle of the head to each of the angles round it. */
export function measureGaze(drawings: readonly Grid[], ownership: readonly number[][], frame: number): MeasuredFrame {
  const [column, row] = [frame % 7, Math.floor(frame / 7)];
  return finish(
    DIRECTIONS.map(([dx, dy]) => {
      const [toColumn, toRow] = [column + dx, row + dy];
      const target = toRow * 7 + toColumn;
      const [from, to] = [drawings[frame], drawings[target]];
      if (toColumn < 0 || toColumn > 6 || toRow < 0 || toRow > 4 || !from || !to) return STILL;
      return measureVertices(from, to, 28, (vertex) =>
        Math.min(at(ownership[frame] ?? [], vertex), at(ownership[target] ?? [], vertex)),
      );
    }),
  );
}

/** The movement from one stage of lying down to the stages before and after it. */
export function measureBody(drawings: readonly Grid[], frame: number): MeasuredFrame {
  return finish(
    [frame - 1, frame + 1].map((target) => {
      const [from, to] = [drawings[frame], drawings[target]];
      if (!from || !to) return STILL;
      // Feet and ground remain on the common baseline while the body lowers.
      return measureVertices(from, to, 42, (_, y) => clamp((GROUND.top - y) / GROUND.fade, 0, 1));
    }),
  );
}
