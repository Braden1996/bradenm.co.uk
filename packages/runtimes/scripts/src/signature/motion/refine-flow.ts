import { at, createGrid, difference, draw, sample, type Flow, type Grid } from "./grid";

/*
 * Variational refinement, as OpenCV's `VariationalRefinement` does it (Brox et al., 2004): find the small
 * change in the flow that best keeps brightness and its gradients constant while neighbours still move
 * alike. Each round linearises that, and solves it by over-relaxing the odd and even pixels in turn.
 */
const ALPHA = 20;
const DELTA = 5;
const GAMMA = 10;
const EPSILON = 0.01 ** 2;
const ZETA = 0.1 ** 2;
const OMEGA = 1.6;
const ROUNDS = 10;
const RELAXATIONS = 5;

/** The picture's derivatives. `t` is the change from the first picture to the second. */
type Derivatives = Record<"x" | "y" | "t" | "xx" | "xy" | "yy" | "xt" | "yt", Float32Array>;

/** Two equations in each pixel's change: `xx·dx + xy·dy = x` and `xy·dx + yy·dy = y`. */
type System = Record<"xx" | "xy" | "yy" | "x" | "y", Float32Array>;

function derive(first: Grid, second: Grid, flow: Flow): Derivatives {
  const { width, height } = first;
  const warped = draw(width, height, (x, y) => {
    const index = y * width + x;
    return sample(second, x + at(flow.x.data, index), y + at(flow.y.data, index));
  });
  const mean = draw(width, height, (x, y) => (at(first.data, y * width + x) + at(warped.data, y * width + x)) / 2);
  const change = draw(width, height, (x, y) => at(warped.data, y * width + x) - at(first.data, y * width + x));
  const across = difference(mean, 1, 0);
  const down = difference(mean, 0, 1);
  return {
    x: across.data,
    y: down.data,
    t: change.data,
    xx: difference(across, 1, 0).data,
    xy: difference(across, 0, 1).data,
    yy: difference(down, 0, 1).data,
    xt: difference(change, 1, 0).data,
    yt: difference(change, 0, 1).data,
  };
}

/** How each pixel's change should follow the pictures. */
function addData(system: System, derivatives: Derivatives, change: Flow) {
  for (let index = 0; index < system.x.length; index += 1) {
    const x = at(derivatives.x, index);
    const y = at(derivatives.y, index);
    const t = at(derivatives.t, index);
    const xx = at(derivatives.xx, index);
    const xy = at(derivatives.xy, index);
    const yy = at(derivatives.yy, index);
    const xt = at(derivatives.xt, index);
    const yt = at(derivatives.yt, index);
    const dx = at(change.x.data, index);
    const dy = at(change.y.data, index);

    const norm = x * x + y * y + ZETA;
    const brightness = t + x * dx + y * dy;
    const trust = DELTA / 2 / Math.sqrt((brightness * brightness) / norm + EPSILON) / norm;

    const normX = xx * xx + xy * xy + ZETA;
    const normY = yy * yy + xy * xy + ZETA;
    const gradientX = xt + xx * dx + xy * dy;
    const gradientY = yt + xy * dx + yy * dy;
    const mismatch = (gradientX * gradientX) / normX + (gradientY * gradientY) / normY;
    const gradientTrust = GAMMA / 2 / Math.sqrt(mismatch + EPSILON);
    const trustX = gradientTrust / normX;
    const trustY = gradientTrust / normY;

    system.xx[index] = trust * x * x + ZETA + trustX * xx * xx + trustY * xy * xy;
    system.xy[index] = trust * x * y + trustX * xx * xy + trustY * xy * yy;
    system.yy[index] = trust * y * y + ZETA + trustX * xy * xy + trustY * yy * yy;
    system.x[index] = -(trust * t * x + trustX * xx * xt + trustY * xy * yt);
    system.y[index] = -(trust * t * y + trustX * xy * xt + trustY * yy * yt);
  }
}

/** Ties a pixel to the one beside or below it, as strongly as they already agree. */
function tie(system: System, flow: Flow, weight: number, index: number, next: number) {
  const x = weight * (at(flow.x.data, next) - at(flow.x.data, index));
  const y = weight * (at(flow.y.data, next) - at(flow.y.data, index));
  system.x[index] = at(system.x, index) + x;
  system.y[index] = at(system.y, index) + y;
  system.x[next] = at(system.x, next) - x;
  system.y[next] = at(system.y, next) - y;
  system.xx[index] = at(system.xx, index) + weight;
  system.yy[index] = at(system.yy, index) + weight;
  system.xx[next] = at(system.xx, next) + weight;
  system.yy[next] = at(system.yy, next) + weight;
}

function step(grid: Grid, index: number, next: number) {
  return at(grid.data, next) - at(grid.data, index);
}

function addSmoothness(system: System, weights: Grid, flow: Flow, current: Flow) {
  const { width, height } = weights;
  for (let index = 0; index < width * height; index += 1) {
    const beside = index % width < width - 1 ? index + 1 : index;
    const below = index + width < width * height ? index + width : index;
    const roughness =
      step(current.x, index, beside) ** 2 +
      step(current.y, index, beside) ** 2 +
      step(current.x, index, below) ** 2 +
      step(current.y, index, below) ** 2;
    const weight = ALPHA / 2 / Math.sqrt(roughness + EPSILON);
    weights.data[index] = weight;
    if (beside !== index) tie(system, flow, weight, index, beside);
    if (below !== index) tie(system, flow, weight, index, below);
  }
}

/** Improves every other pixel's change from its neighbours'. */
function relax(system: System, { width, height, data: weights }: Grid, change: Flow, parity: number) {
  const x = change.x.data;
  const y = change.y.data;
  for (let row = 0; row < height; row += 1) {
    for (let column = (row + parity) % 2; column < width; column += 2) {
      const index = row * width + column;
      const weight = at(weights, index);
      const fromLeft = column > 0 ? at(weights, index - 1) : 0;
      const fromAbove = row > 0 ? at(weights, index - width) : 0;
      const toRight = column < width - 1 ? weight : 0;
      const toBelow = row < height - 1 ? weight : 0;
      const pullX =
        fromLeft * at(x, index - 1) +
        toRight * at(x, index + 1) +
        fromAbove * at(x, index - width) +
        toBelow * at(x, index + width);
      const pullY =
        fromLeft * at(y, index - 1) +
        toRight * at(y, index + 1) +
        fromAbove * at(y, index - width) +
        toBelow * at(y, index + width);
      const dx = at(x, index);
      const dy = at(y, index);
      const xy = at(system.xy, index);
      const nextX = dx + OMEGA * ((pullX + at(system.x, index) - dy * xy) / at(system.xx, index) - dx);
      x[index] = nextX;
      y[index] = dy + OMEGA * ((pullY + at(system.y, index) - nextX * xy) / at(system.yy, index) - dy);
    }
  }
}

function add(first: Grid, second: Grid) {
  return draw(first.width, first.height, (x, y) => {
    const index = y * first.width + x;
    return at(first.data, index) + at(second.data, index);
  });
}

export function refineFlow(first: Grid, second: Grid, flow: Flow): Flow {
  const { width, height } = first;
  const derivatives = derive(first, second, flow);
  const empty = () => new Float32Array(width * height);
  const system: System = { xx: empty(), xy: empty(), yy: empty(), x: empty(), y: empty() };
  const weights = createGrid(width, height);
  const change: Flow = { x: createGrid(width, height), y: createGrid(width, height) };
  let current = flow;
  for (let round = 0; round < ROUNDS; round += 1) {
    addData(system, derivatives, change);
    addSmoothness(system, weights, flow, current);
    for (let relaxation = 0; relaxation < RELAXATIONS; relaxation += 1) {
      relax(system, weights, change, 0);
      relax(system, weights, change, 1);
    }
    current = { x: add(flow.x, change.x), y: add(flow.y, change.y) };
  }
  return current;
}
