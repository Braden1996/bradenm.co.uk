import { halve, opticalFlow, pyramid, sampleAt, type Flow, type Plane } from "./optical-flow";

/**
 * Match every printed dot in one frame to a unique dot in the next, following
 * the rules in docs/portrait.md.
 */
export const COLUMNS = 400;
export const ROWS = 207;
const CELLS = COLUMNS * ROWS;
const PITCH = [3.6, 3.87] as const;
const SOURCE_PITCH = [PITCH[0] / 1.03, PITCH[1] / 1.03] as const;
const INCOMING = 1 << 17;
const WIDTH = 1200;
const HEIGHT = 800;

interface Frame {
  rgb: Uint8Array; // 1200×800×3
  matte: Uint8Array; // 1200×800
}
interface Prepared {
  rgb: Uint8Array;
  levels: Plane[];
  cellRgb: Float32Array;
  visible: Uint8Array;
  subject: Uint8Array;
}
export interface PairReport {
  pair: number;
  visibleMatchedFraction: number;
  movingRegionMatchedFraction: number;
  denseForwardBackwardP95SourcePixels: number;
  densePhotometricResidual: number;
  movingDots: number;
  transport: boolean;
}

const sourceX = (column: number) => ((column + 0.5) * PITCH[0] - 720) / 1.03 + 590.4;
const sourceY = (row: number) => ((row + 0.5) * PITCH[1] - 400) / 1.03 + 400;

function sampleRgb(rgb: Uint8Array, x: number, y: number, channel: number) {
  const cx = Math.min(Math.max(x, 0), WIDTH - 1);
  const cy = Math.min(Math.max(y, 0), HEIGHT - 1);
  const x0 = Math.min(cx | 0, WIDTH - 2);
  const y0 = Math.min(cy | 0, HEIGHT - 2);
  const fx = cx - x0;
  const fy = cy - y0;
  const i = (y0 * WIDTH + x0) * 3 + channel;
  const below = i + WIDTH * 3;
  return (
    (((rgb[i] ?? 0) * (1 - fx) + (rgb[i + 3] ?? 0) * fx) * (1 - fy) +
      ((rgb[below] ?? 0) * (1 - fx) + (rgb[below + 3] ?? 0) * fx) * fy) /
    255
  );
}

export function prepare({ rgb, matte }: Frame, support: Uint8Array): Prepared {
  const grey = new Float32Array(WIDTH * HEIGHT);
  for (let i = 0; i < grey.length; i++)
    grey[i] = 0.299 * (rgb[3 * i] ?? 0) + 0.587 * (rgb[3 * i + 1] ?? 0) + 0.114 * (rgb[3 * i + 2] ?? 0);
  const half = halve({ width: WIDTH, height: HEIGHT, data: grey });
  const small = halve({ width: WIDTH, height: HEIGHT, data: Float32Array.from(matte) });
  const cellRgb = new Float32Array(CELLS * 3);
  const visible = new Uint8Array(CELLS);
  for (let id = 0; id < CELLS; id++) {
    const column = id % COLUMNS;
    const x = sourceX(column) - 0.5;
    const y = sourceY((id / COLUMNS) | 0) - 0.5;
    for (let c = 0; c < 3; c++) cellRgb[3 * id + c] = sampleRgb(rgb, x, y, c);
    const stage = (column + 0.5) * PITCH[0];
    const cover = Math.max(sampleAt(matte, WIDTH, HEIGHT, x, y), sampleAt(support, WIDTH, HEIGHT, x, y)) / 255;
    const t = Math.min(Math.max((cover - 0.04) / 0.88, 0), 1);
    visible[id] = t * t * (3 - 2 * t) > 0.002 && stage >= 117.6 && stage <= 1322.4 ? 1 : 0;
  }
  return {
    rgb,
    levels: pyramid(half),
    cellRgb,
    visible,
    subject: Uint8Array.from(small.data, (m) => (m > 128 ? 1 : 0)),
  };
}

const flowAt = (plane: Float32Array, flow: Flow, x: number, y: number) =>
  2 * sampleAt(plane, flow.width, flow.height, x / 2 - 0.5, y / 2 - 0.5);

export function matchPair(a: Prepared, b: Prepared, pair: number) {
  const forward = opticalFlow(a.levels, b.levels);
  const backward = opticalFlow(b.levels, a.levels);
  const target = new Int32Array(CELLS).fill(-1);
  const origin = new Int32Array(CELLS).fill(-1);
  const moveX = new Float32Array(CELLS);
  const moveY = new Float32Array(CELLS);
  const backX = new Float32Array(CELLS);
  const backY = new Float32Array(CELLS);
  const loop = new Float32Array(CELLS);
  const photo = new Float32Array(CELLS);
  for (let id = 0; id < CELLS; id++) {
    const x = sourceX(id % COLUMNS);
    const y = sourceY((id / COLUMNS) | 0);
    const fx = flowAt(forward.u, forward, x, y);
    const fy = flowAt(forward.v, forward, x, y);
    moveX[id] = fx / SOURCE_PITCH[0];
    moveY[id] = fy / SOURCE_PITCH[1];
    backX[id] = flowAt(backward.u, backward, x, y) / SOURCE_PITCH[0];
    backY[id] = flowAt(backward.v, backward, x, y) / SOURCE_PITCH[1];
    loop[id] = Math.hypot(
      (fx + flowAt(backward.u, backward, x + fx, y + fy)) / SOURCE_PITCH[0],
      (fy + flowAt(backward.v, backward, x + fx, y + fy)) / SOURCE_PITCH[1],
    );
    for (let c = 0; c < 3; c++)
      photo[id] =
        (photo[id] ?? 0) + Math.abs(sampleRgb(b.rgb, x + fx - 0.5, y + fy - 0.5, c) - (a.cellRgb[3 * id + c] ?? 0)) / 3;
    const still = Math.hypot(moveX[id] ?? 0, moveY[id] ?? 0) < 0.3 && (loop[id] ?? 0) < 0.75 && (photo[id] ?? 0) < 0.18;
    if ((!(a.visible[id] ?? 0) && !(b.visible[id] ?? 0)) || ((a.visible[id] ?? 0) && (b.visible[id] ?? 0) && still)) {
      target[id] = id;
      origin[id] = id;
    }
  }

  const candidates: { from: number; to: number; cost: number }[] = [];
  for (let id = 0; id < CELLS; id++) {
    if (!(a.visible[id] ?? 0) || (target[id] ?? 0) >= 0) continue;
    const confidence = Math.exp(-((loop[id] ?? 0) ** 2)) * Math.exp(-(((photo[id] ?? 0) / 0.18) ** 2));
    if (confidence <= 0.08 || (loop[id] ?? 0) >= 1.5 || (photo[id] ?? 0) >= 0.25) continue;
    const column = id % COLUMNS;
    const row = (id / COLUMNS) | 0;
    const px = column + (moveX[id] ?? 0);
    const py = row + (moveY[id] ?? 0);
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const tx = Math.round(px) + dx;
        const ty = Math.round(py) + dy;
        if (tx < 0 || ty < 0 || tx >= COLUMNS || ty >= ROWS) continue;
        const to = ty * COLUMNS + tx;
        const residual = Math.hypot(tx - px, ty - py);
        if (residual > 1.5 || !(b.visible[to] ?? 0) || (origin[to] ?? 0) >= 0) continue;
        const reverse = Math.hypot(tx + (backX[to] ?? 0) - column, ty + (backY[to] ?? 0) - row);
        if (reverse > 2) continue;
        let colour = 0;
        for (let c = 0; c < 3; c++) colour += Math.abs((b.cellRgb[3 * to + c] ?? 0) - (a.cellRgb[3 * id + c] ?? 0)) / 3;
        candidates.push({
          from: id,
          to,
          cost: residual ** 2 + 0.15 * reverse ** 2 + 0.4 * (1 - confidence) + 0.35 * colour,
        });
      }
  }
  candidates.sort((left, right) => left.cost - right.cost);
  for (const { from, to } of candidates)
    if ((target[from] ?? 0) < 0 && (origin[to] ?? 0) < 0) {
      target[from] = to;
      origin[to] = from;
    }

  let visible = 0;
  let matched = 0;
  let active = 0;
  let activeMatched = 0;
  let movingDots = 0;
  const codes = new Uint32Array(CELLS);
  for (let id = 0; id < CELLS; id++) {
    codes[id] = ((target[id] ?? 0) + 1) | ((origin[id] ?? 0) >= 0 ? INCOMING : 0);
    if (!(a.visible[id] ?? 0)) continue;
    visible++;
    if ((target[id] ?? 0) >= 0) matched++;
    if ((target[id] ?? 0) >= 0 && (target[id] ?? 0) !== id) movingDots++;
    if (Math.hypot(moveX[id] ?? 0, moveY[id] ?? 0) > 0.5) {
      active++;
      if ((target[id] ?? 0) >= 0) activeMatched++;
    }
  }

  const errors: number[] = [];
  let residual = 0;
  const { width, height } = forward;
  const [before] = a.levels;
  const [after] = b.levels;
  if (!before || !after) throw new Error("A frame needs at least one level");
  for (let i = 0; i < width * height; i++) {
    if (!(a.subject[i] ?? 0)) continue;
    const x = (i % width) + (forward.u[i] ?? 0);
    const y = ((i / width) | 0) + (forward.v[i] ?? 0);
    errors.push(
      2 *
        Math.hypot(
          (forward.u[i] ?? 0) + sampleAt(backward.u, width, height, x, y),
          (forward.v[i] ?? 0) + sampleAt(backward.v, width, height, x, y),
        ),
    );
    residual += Math.abs(sampleAt(after.data, width, height, x, y) - (before.data[i] ?? 0)) / 255;
  }
  errors.sort((left, right) => left - right);
  const p95 = errors[Math.floor(0.95 * (errors.length - 1))] ?? 0;
  const report: PairReport = {
    pair,
    visibleMatchedFraction: matched / visible,
    movingRegionMatchedFraction: activeMatched / Math.max(1, active),
    denseForwardBackwardP95SourcePixels: p95,
    densePhotometricResidual: residual / errors.length,
    movingDots,
    transport: matched / visible >= 0.9 && activeMatched / Math.max(1, active) >= 0.7 && p95 <= 12,
  };
  return { codes, report };
}
