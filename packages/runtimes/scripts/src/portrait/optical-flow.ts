/**
 * Dense optical flow after Kroeger et al., "Fast Optical Flow using Dense
 * Inverse Search", followed by a variational smoothing pass. It plays the part
 * OpenCV's DISOpticalFlow once played here, with the same settings.
 * Images are single-channel, 0–255, with integer pixel centres.
 */
export interface Plane {
  width: number;
  height: number;
  data: Float32Array;
}
export interface Flow {
  width: number;
  height: number;
  u: Float32Array;
  v: Float32Array;
}

const PATCH = 8;
const STRIDE = 3;
const DESCENT_STEPS = 20; // for each of the two propagation sweeps
const REFINE_STEPS = 10;
const SOLVER_STEPS = 5;
const SMOOTHNESS = 20;
const BRIGHTNESS = 5;
const GRADIENT = 10;
const EPSILON2 = 1e-6;
const ZETA2 = 0.01;

const clamp = (value: number, low: number, high: number) => (value < low ? low : value > high ? high : value);

/** Bilinear lookup that repeats the border. */
export function sampleAt(data: ArrayLike<number>, width: number, height: number, x: number, y: number) {
  const cx = clamp(x, 0, width - 1);
  const cy = clamp(y, 0, height - 1);
  const x0 = Math.min(cx | 0, width - 2);
  const y0 = Math.min(cy | 0, height - 2);
  const fx = cx - x0;
  const fy = cy - y0;
  const i = y0 * width + x0;
  return (
    ((data[i] ?? 0) * (1 - fx) + (data[i + 1] ?? 0) * fx) * (1 - fy) +
    ((data[i + width] ?? 0) * (1 - fx) + (data[i + width + 1] ?? 0) * fx) * fy
  );
}

export function halve({ data, width, height }: Plane): Plane {
  const w = width >> 1;
  const h = height >> 1;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 2 * y * width + 2 * x;
      out[y * w + x] = ((data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + width] ?? 0) + (data[i + width + 1] ?? 0)) / 4;
    }
  return { width: w, height: h, data: out };
}

function gradients({ data, width, height }: Plane) {
  const gx = new Float32Array(data.length);
  const gy = new Float32Array(data.length);
  for (let y = 0; y < height; y++) {
    const up = Math.max(y - 1, 0) * width;
    const down = Math.min(y + 1, height - 1) * width;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      gx[i] = ((data[y * width + Math.min(x + 1, width - 1)] ?? 0) - (data[y * width + Math.max(x - 1, 0)] ?? 0)) / 2;
      gy[i] = ((data[down + x] ?? 0) - (data[up + x] ?? 0)) / 2;
    }
  }
  return { gx, gy };
}

/** Fit one displacement per overlapping patch, then blend patches per pixel. */
function searchPatches(a: Plane, b: Plane, start: Flow): Flow {
  const { width, height } = a;
  const { gx, gy } = gradients(a);
  const columns = 1 + Math.floor((width - PATCH) / STRIDE);
  const rows = 1 + Math.floor((height - PATCH) / STRIDE);
  const pu = new Float32Array(columns * rows);
  const pv = new Float32Array(columns * rows);
  const N = PATCH * PATCH;
  const difference = new Float32Array(N);

  // Mean-normalised squared error; fills `difference` for the caller.
  const compare = (px: number, py: number, u: number, v: number) => {
    const x = clamp(px + u, -PATCH, width);
    const y = clamp(py + v, -PATCH, height);
    let sum = 0;
    let squares = 0;
    const inside = x >= 0 && y >= 0 && x + PATCH < width && y + PATCH < height;
    const left = Math.floor(x);
    const top = Math.floor(y);
    const fx = x - left;
    const fy = y - top;
    const w00 = (1 - fx) * (1 - fy);
    const w01 = fx * (1 - fy);
    const w10 = (1 - fx) * fy;
    const w11 = fx * fy;
    for (let r = 0, k = 0; r < PATCH; r++) {
      let j = (top + r) * width + left;
      let i = (py + r) * width + px;
      for (let c = 0; c < PATCH; c++, k++, i++, j++) {
        const value = inside
          ? w00 * (b.data[j] ?? 0) +
            w01 * (b.data[j + 1] ?? 0) +
            w10 * (b.data[j + width] ?? 0) +
            w11 * (b.data[j + width + 1] ?? 0)
          : sampleAt(b.data, width, height, x + c, y + r);
        const d = value - (a.data[i] ?? 0);
        difference[k] = d;
        sum += d;
        squares += d * d;
      }
    }
    const mean = sum / N;
    for (let k = 0; k < N; k++) difference[k] = (difference[k] ?? 0) - mean;
    return squares - sum * mean;
  };

  for (let sweep = 0; sweep < 2; sweep++) {
    const step = sweep === 0 ? 1 : -1;
    for (let n = 0; n < columns * rows; n++) {
      const p = sweep === 0 ? n : columns * rows - 1 - n;
      const column = p % columns;
      const row = (p / columns) | 0;
      const px = column * STRIDE;
      const py = row * STRIDE;
      if (sweep === 0) {
        const centre = (py + PATCH / 2) * width + px + PATCH / 2;
        pu[p] = start.u[centre] ?? 0;
        pv[p] = start.v[centre] ?? 0;
      }
      let u = pu[p] ?? 0;
      let v = pv[p] ?? 0;
      let best = compare(px, py, u, v);
      const consider = (q: number) => {
        const error = compare(px, py, pu[q] ?? 0, pv[q] ?? 0);
        if (error < best) {
          best = error;
          u = pu[q] ?? 0;
          v = pv[q] ?? 0;
        }
      };
      if (column - step >= 0 && column - step < columns) consider(p - step);
      if (row - step >= 0 && row - step < rows) consider(p - step * columns);

      let xx = 0;
      let xy = 0;
      let yy = 0;
      let sx = 0;
      let sy = 0;
      for (let r = 0; r < PATCH; r++)
        for (let c = 0, i = (py + r) * width + px; c < PATCH; c++, i++) {
          xx += (gx[i] ?? 0) * (gx[i] ?? 0);
          xy += (gx[i] ?? 0) * (gy[i] ?? 0);
          yy += (gy[i] ?? 0) * (gy[i] ?? 0);
          sx += gx[i] ?? 0;
          sy += gy[i] ?? 0;
        }
      xx -= (sx * sx) / N;
      xy -= (sx * sy) / N;
      yy -= (sy * sy) / N;
      const determinant = xx * yy - xy * xy;
      if (determinant > 1e-3) {
        const seedU = u;
        const seedV = v;
        let current = compare(px, py, u, v);
        for (let iteration = 0; iteration < DESCENT_STEPS; iteration++) {
          let bx = 0;
          let by = 0;
          for (let r = 0, k = 0; r < PATCH; r++)
            for (let c = 0, i = (py + r) * width + px; c < PATCH; c++, i++, k++) {
              bx += (difference[k] ?? 0) * (gx[i] ?? 0);
              by += (difference[k] ?? 0) * (gy[i] ?? 0);
            }
          const du = (yy * bx - xy * by) / determinant;
          const dv = (xx * by - xy * bx) / determinant;
          const next = compare(px, py, u - du, v - dv);
          if (next >= current) break;
          u -= du;
          v -= dv;
          current = next;
          if (du * du + dv * dv < 1e-4) break;
        }
        // A patch that slid further than its own size has lost its subject.
        if (Math.hypot(u - seedU, v - seedV) > PATCH) {
          u = seedU;
          v = seedV;
        }
      }
      pu[p] = u;
      pv[p] = v;
    }
  }

  const u = new Float32Array(width * height);
  const v = new Float32Array(width * height);
  const total = new Float32Array(width * height);
  for (let p = 0; p < columns * rows; p++) {
    const px = (p % columns) * STRIDE;
    const py = ((p / columns) | 0) * STRIDE;
    for (let r = 0; r < PATCH; r++)
      for (let c = 0; c < PATCH; c++) {
        const i = (py + r) * width + px + c;
        const error = Math.abs(
          sampleAt(b.data, width, height, px + c + (pu[p] ?? 0), py + r + (pv[p] ?? 0)) - (a.data[i] ?? 0),
        );
        const weight = 1 / Math.max(1, error);
        u[i] = (u[i] ?? 0) + (pu[p] ?? 0) * weight;
        v[i] = (v[i] ?? 0) + (pv[p] ?? 0) * weight;
        total[i] = (total[i] ?? 0) + weight;
      }
  }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if ((total[i] ?? 0) > 0) {
        u[i] = (u[i] ?? 0) / (total[i] ?? 0);
        v[i] = (v[i] ?? 0) / (total[i] ?? 0);
      } else {
        // The last row or column can fall outside the patch grid.
        const j =
          Math.min(y, (rows - 1) * STRIDE + PATCH - 1) * width + Math.min(x, (columns - 1) * STRIDE + PATCH - 1);
        u[i] = u[j] ?? 0;
        v[i] = v[j] ?? 0;
      }
    }
  return { width, height, u, v };
}

/** Brightness and gradient constancy with a robust smoothness term. */
function refine(a: Plane, b: Plane, flow: Flow) {
  const { width, height, u, v } = flow;
  const size = width * height;
  const warped = new Float32Array(size);
  const average = new Float32Array(size);
  const change = new Float32Array(size);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      warped[i] = sampleAt(b.data, width, height, x + (u[i] ?? 0), y + (v[i] ?? 0));
      average[i] = ((warped[i] ?? 0) + (a.data[i] ?? 0)) / 2;
      change[i] = (warped[i] ?? 0) - (a.data[i] ?? 0);
    }
  const plane = (data: Float32Array): Plane => ({ width, height, data });
  const { gx: slopeX, gy: slopeY } = gradients(plane(average));
  const { gx: slopeXX, gy: slopeXY } = gradients(plane(slopeX));
  const { gy: slopeYY } = gradients(plane(slopeY));
  const { gx: changeX, gy: changeY } = gradients(plane(change));
  const du = new Float32Array(size);
  const dv = new Float32Array(size);
  const a11 = new Float32Array(size);
  const a12 = new Float32Array(size);
  const a22 = new Float32Array(size);
  const b1 = new Float32Array(size);
  const b2 = new Float32Array(size);
  const smooth = new Float32Array(size);
  for (let step = 0; step < REFINE_STEPS; step++) {
    for (let i = 0; i < size; i++) {
      const n0 = 1 / ((slopeX[i] ?? 0) * (slopeX[i] ?? 0) + (slopeY[i] ?? 0) * (slopeY[i] ?? 0) + ZETA2);
      const e0 = (change[i] ?? 0) + (slopeX[i] ?? 0) * (du[i] ?? 0) + (slopeY[i] ?? 0) * (dv[i] ?? 0);
      const w0 = (BRIGHTNESS * n0) / Math.sqrt(e0 * e0 * n0 + EPSILON2);
      const n1 = 1 / ((slopeXX[i] ?? 0) * (slopeXX[i] ?? 0) + (slopeXY[i] ?? 0) * (slopeXY[i] ?? 0) + ZETA2);
      const n2 = 1 / ((slopeYY[i] ?? 0) * (slopeYY[i] ?? 0) + (slopeXY[i] ?? 0) * (slopeXY[i] ?? 0) + ZETA2);
      const e1 = (changeX[i] ?? 0) + (slopeXX[i] ?? 0) * (du[i] ?? 0) + (slopeXY[i] ?? 0) * (dv[i] ?? 0);
      const e2 = (changeY[i] ?? 0) + (slopeXY[i] ?? 0) * (du[i] ?? 0) + (slopeYY[i] ?? 0) * (dv[i] ?? 0);
      const w = GRADIENT / Math.sqrt(e1 * e1 * n1 + e2 * e2 * n2 + EPSILON2);
      const w1 = w * n1;
      const w2 = w * n2;
      a11[i] =
        w0 * (slopeX[i] ?? 0) * (slopeX[i] ?? 0) +
        w1 * (slopeXX[i] ?? 0) * (slopeXX[i] ?? 0) +
        w2 * (slopeXY[i] ?? 0) * (slopeXY[i] ?? 0) +
        ZETA2;
      a12[i] =
        w0 * (slopeX[i] ?? 0) * (slopeY[i] ?? 0) +
        w1 * (slopeXX[i] ?? 0) * (slopeXY[i] ?? 0) +
        w2 * (slopeXY[i] ?? 0) * (slopeYY[i] ?? 0);
      a22[i] =
        w0 * (slopeY[i] ?? 0) * (slopeY[i] ?? 0) +
        w1 * (slopeXY[i] ?? 0) * (slopeXY[i] ?? 0) +
        w2 * (slopeYY[i] ?? 0) * (slopeYY[i] ?? 0) +
        ZETA2;
      b1[i] = -(
        w0 * (change[i] ?? 0) * (slopeX[i] ?? 0) +
        w1 * (slopeXX[i] ?? 0) * (changeX[i] ?? 0) +
        w2 * (slopeXY[i] ?? 0) * (changeY[i] ?? 0)
      );
      b2[i] = -(
        w0 * (change[i] ?? 0) * (slopeY[i] ?? 0) +
        w1 * (slopeXY[i] ?? 0) * (changeX[i] ?? 0) +
        w2 * (slopeYY[i] ?? 0) * (changeY[i] ?? 0)
      );
    }
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++, i++) {
        const r = x + 1 < width ? i + 1 : i;
        const d = y + 1 < height ? i + width : i;
        const ux = (u[r] ?? 0) + (du[r] ?? 0) - (u[i] ?? 0) - (du[i] ?? 0);
        const vx = (v[r] ?? 0) + (dv[r] ?? 0) - (v[i] ?? 0) - (dv[i] ?? 0);
        const uy = (u[d] ?? 0) + (du[d] ?? 0) - (u[i] ?? 0) - (du[i] ?? 0);
        const vy = (v[d] ?? 0) + (dv[d] ?? 0) - (v[i] ?? 0) - (dv[i] ?? 0);
        smooth[i] = SMOOTHNESS / Math.sqrt(ux * ux + vx * vx + uy * uy + vy * vy + EPSILON2);
      }
    for (let pass = 0; pass < SOLVER_STEPS; pass++)
      for (let y = 0, i = 0; y < height; y++)
        for (let x = 0; x < width; x++, i++) {
          let sum = 0;
          let su = 0;
          let sv = 0;
          const pull = (j: number, weight: number) => {
            sum += weight;
            su += weight * ((u[j] ?? 0) + (du[j] ?? 0) - (u[i] ?? 0));
            sv += weight * ((v[j] ?? 0) + (dv[j] ?? 0) - (v[i] ?? 0));
          };
          if (x > 0) pull(i - 1, smooth[i - 1] ?? 0);
          if (x + 1 < width) pull(i + 1, smooth[i] ?? 0);
          if (y > 0) pull(i - width, smooth[i - width] ?? 0);
          if (y + 1 < height) pull(i + width, smooth[i] ?? 0);
          du[i] =
            (du[i] ?? 0) +
            1.6 * ((su + (b1[i] ?? 0) - (a12[i] ?? 0) * (dv[i] ?? 0)) / ((a11[i] ?? 0) + sum) - (du[i] ?? 0));
          dv[i] =
            (dv[i] ?? 0) +
            1.6 * ((sv + (b2[i] ?? 0) - (a12[i] ?? 0) * (du[i] ?? 0)) / ((a22[i] ?? 0) + sum) - (dv[i] ?? 0));
        }
  }
  for (let i = 0; i < size; i++) {
    u[i] = (u[i] ?? 0) + (du[i] ?? 0);
    v[i] = (v[i] ?? 0) + (dv[i] ?? 0);
  }
}

export function pyramid(image: Plane, levels = 6): Plane[] {
  const planes = [image];
  let smallest = image;
  while (planes.length < levels) {
    smallest = halve(smallest);
    planes.push(smallest);
  }
  return planes;
}

/** Flow from `a` to `b`: the pixel at p in `a` is found at p + flow(p) in `b`. */
export function opticalFlow(a: readonly Plane[], b: readonly Plane[]): Flow {
  let flow: Flow | undefined;
  for (let level = a.length - 1; level >= 0; level--) {
    const from = a[level];
    const to = b[level];
    if (!from || !to) throw new Error("Both pyramids need the same number of levels");
    const { width, height } = from;
    const start: Flow = { width, height, u: new Float32Array(width * height), v: new Float32Array(width * height) };
    if (flow)
      for (let y = 0, i = 0; y < height; y++)
        for (let x = 0; x < width; x++, i++) {
          const sx = (x + 0.5) / 2 - 0.5;
          const sy = (y + 0.5) / 2 - 0.5;
          start.u[i] = 2 * sampleAt(flow.u, flow.width, flow.height, sx, sy);
          start.v[i] = 2 * sampleAt(flow.v, flow.width, flow.height, sx, sy);
        }
    flow = searchPatches(from, to, start);
    refine(from, to, flow);
  }
  if (!flow) throw new Error("Optical flow needs at least one pyramid level");
  return flow;
}
