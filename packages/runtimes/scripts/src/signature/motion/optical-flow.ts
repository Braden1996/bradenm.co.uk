import { at, clamp, createGrid, draw, enlarge, halve, mirror, type Flow, type Grid } from "./grid";
import { refineFlow } from "./refine-flow";

/*
 * Dense inverse search (Kroeger et al., 2016), following OpenCV's `DISOpticalFlow` at its medium preset but
 * down to full size. From the smallest pair of pictures to the largest, it slides small patches of the first
 * over the second until they match, spreads what they found over every pixel, and refines the result.
 */
const PATCH = 8;
const STRIDE = 3;
const DESCENTS = 25;
/** Patches in one band of rows never copy from another. */
const BANDS = 8;
/** How far a patch may leave the picture. */
const BORDER = 16;
const TINY = 0.001;

/** A picture with its edges carried on for `BORDER` pixels, so that a patch can hang over them. */
interface Level {
  readonly first: Grid;
  readonly second: Grid;
  readonly bordered: Grid;
  readonly slopeX: Grid;
  readonly slopeY: Grid;
}

/** What a patch says about which way it can slide: sums over it of its slopes and of their products. */
interface Texture {
  readonly x: number;
  readonly y: number;
  readonly xx: number;
  readonly xy: number;
  readonly yy: number;
}

interface Match {
  readonly error: number;
  /** The slopes of the error, across and down. */
  readonly x: number;
  readonly y: number;
}

/** Sobel's slope, whose edge acts as a mirror. */
function slope({ width, height, data }: Grid, vertical: boolean) {
  const pixel = (x: number, y: number) => at(data, mirror(y, height) * width + mirror(x, width));
  return draw(width, height, (x, y) => {
    const step = (side: number) =>
      vertical ? pixel(x + side, y + 1) - pixel(x + side, y - 1) : pixel(x + 1, y + side) - pixel(x - 1, y + side);
    return step(-1) + 2 * step(0) + step(1);
  });
}

function prepareLevel(first: Grid, second: Grid): Level {
  const { width, height, data } = second;
  const bordered = draw(width + 2 * BORDER, height + 2 * BORDER, (x, y) =>
    at(data, clamp(y - BORDER, 0, height - 1) * width + clamp(x - BORDER, 0, width - 1)),
  );
  return { first, second, bordered, slopeX: slope(first, false), slopeY: slope(first, true) };
}

function readTexture({ slopeX, slopeY }: Level, left: number, top: number): Texture {
  let [x, y, xx, xy, yy] = [0, 0, 0, 0, 0];
  for (let row = top; row < top + PATCH; row += 1) {
    for (let index = row * slopeX.width + left; index < row * slopeX.width + left + PATCH; index += 1) {
      const across = at(slopeX.data, index);
      const down = at(slopeY.data, index);
      x += across;
      y += down;
      xx += across * across;
      xy += across * down;
      yy += down * down;
    }
  }
  return { x, y, xx, xy, yy };
}

/** Compares a patch with where it would land. A patch that is lighter or darker all over still matches. */
function compare(
  level: Level,
  texture: Texture,
  [left, top]: readonly [number, number],
  dx: number,
  dy: number,
): Match {
  const { first, bordered, slopeX, slopeY } = level;
  const x = clamp(left + dx + BORDER, BORDER - PATCH + 1, BORDER + first.width - 1);
  const y = clamp(top + dy + BORDER, BORDER - PATCH + 1, BORDER + first.height - 1);
  const [column, row] = [Math.floor(x), Math.floor(y)];
  const [across, down] = [x - column, y - row];
  const topLeft = (1 - down) * (1 - across);
  const topRight = (1 - down) * across;
  const bottomLeft = down * (1 - across);
  const bottomRight = down * across;
  let [sum, squares, sumX, sumY] = [0, 0, 0, 0];
  for (let line = 0; line < PATCH; line += 1) {
    const source = (top + line) * first.width + left;
    const target = (row + line) * bordered.width + column;
    const below = target + bordered.width;
    for (let step = 0; step < PATCH; step += 1) {
      const gap =
        topLeft * at(bordered.data, target + step) +
        topRight * at(bordered.data, target + step + 1) +
        bottomLeft * at(bordered.data, below + step) +
        bottomRight * at(bordered.data, below + step + 1) -
        at(first.data, source + step);
      sum += gap;
      squares += gap * gap;
      sumX += gap * at(slopeX.data, source + step);
      sumY += gap * at(slopeY.data, source + step);
    }
  }
  const mean = sum / (PATCH * PATCH);
  return { error: squares - sum * mean, x: sumX - mean * texture.x, y: sumY - mean * texture.y };
}

/** Slides a patch downhill until it stops getting better. */
function descend(level: Level, texture: Texture, patch: readonly [number, number], start: readonly [number, number]) {
  const determinant = texture.xx * texture.yy - texture.xy * texture.xy;
  const scale = 1 / (Math.abs(determinant) < TINY ? TINY : determinant);
  let [dx, dy] = start;
  let best = Infinity;
  for (let step = 0; step < DESCENTS; step += 1) {
    const { error, x, y } = compare(level, texture, patch, dx, dy);
    dx -= (texture.yy * x - texture.xy * y) * scale;
    dy -= (texture.xx * y - texture.xy * x) * scale;
    if (error >= best) break;
    best = error;
  }
  // A patch that slid further than its own size has most likely lost its way.
  return Math.hypot(dx - start[0], dy - start[1]) <= PATCH ? ([dx, dy] as const) : start;
}

/** Finds where every patch goes, trying what its neighbours found: down and across once, then back. */
function searchPatches(level: Level, flow: Flow): Flow {
  const { width, height } = level.first;
  const columns = 1 + Math.floor((width - PATCH) / STRIDE);
  const rows = 1 + Math.floor((height - PATCH) / STRIDE);
  const band = Math.ceil(rows / BANDS);
  const found: Flow = { x: createGrid(columns, rows), y: createGrid(columns, rows) };
  const textures = Array.from({ length: columns * rows }, (_, index) =>
    readTexture(level, (index % columns) * STRIDE, Math.floor(index / columns) * STRIDE),
  );
  for (const [index] of textures.entries()) {
    const middle = (Math.floor(index / columns) * STRIDE + PATCH / 2) * width + (index % columns) * STRIDE + PATCH / 2;
    found.x.data[index] = at(flow.x.data, middle);
    found.y.data[index] = at(flow.y.data, middle);
  }
  const visit = (index: number, direction: 1 | -1) => {
    const texture = textures[index];
    if (!texture) return;
    const column = index % columns;
    const row = Math.floor(index / columns);
    const patch = [column * STRIDE, row * STRIDE] as const;
    const previousRow = row - direction;
    const sharesBand =
      previousRow >= 0 && previousRow < rows && Math.floor(previousRow / band) === Math.floor(row / band);
    const candidates = [
      index,
      ...(column - direction >= 0 && column - direction < columns ? [index - direction] : []),
      ...(sharesBand ? [index - direction * columns] : []),
    ];
    let best = Infinity;
    let start: readonly [number, number] = [0, 0];
    for (const candidate of candidates) {
      const [dx, dy] = [at(found.x.data, candidate), at(found.y.data, candidate)];
      const { error } = compare(level, texture, patch, dx, dy);
      if (error >= best) continue;
      best = error;
      start = [dx, dy];
    }
    const [dx, dy] = descend(level, texture, patch, start);
    found.x.data[index] = dx;
    found.y.data[index] = dy;
  };
  for (let index = 0; index < textures.length; index += 1) visit(index, 1);
  for (let index = textures.length - 1; index >= 0; index -= 1) visit(index, -1);
  return found;
}

/** The first and last patch that cover a pixel, along one axis. */
function covering(pixel: number, patches: number) {
  const last = Math.min(patches - 1, Math.floor(pixel / STRIDE));
  return [Math.min(last, Math.max(0, Math.ceil((pixel - PATCH + 1) / STRIDE))), last] as const;
}

/** Gives every pixel the mean of the patches over it, trusting those whose match is closest there. */
function spread({ first, second }: Level, patches: Flow): Flow {
  const { width, height } = first;
  const flow: Flow = { x: createGrid(width, height), y: createGrid(width, height) };
  for (let y = 0; y < height; y += 1) {
    const [top, bottom] = covering(y, patches.x.height);
    for (let x = 0; x < width; x += 1) {
      const [left, right] = covering(x, patches.x.width);
      const pixel = y * width + x;
      let [total, sumX, sumY] = [0, 0, 0];
      for (let row = top; row <= bottom; row += 1) {
        for (let column = left; column <= right; column += 1) {
          const dx = at(patches.x.data, row * patches.x.width + column);
          const dy = at(patches.y.data, row * patches.x.width + column);
          const toX = clamp(x + dx, 0, width - 1 - TINY);
          const toY = clamp(y + dy, 0, height - 1 - TINY);
          const [across, down] = [toX % 1, toY % 1];
          const target = Math.floor(toY) * width + Math.floor(toX);
          const landed =
            (1 - down) * ((1 - across) * at(second.data, target) + across * at(second.data, target + 1)) +
            down * ((1 - across) * at(second.data, target + width) + across * at(second.data, target + width + 1));
          const trust = 1 / Math.max(1, Math.abs(landed - at(first.data, pixel)));
          sumX += trust * dx;
          sumY += trust * dy;
          total += trust;
        }
      }
      flow.x.data[pixel] = sumX / total;
      flow.y.data[pixel] = sumY / total;
    }
  }
  return flow;
}

/** The sizes to search at. A patch must still fit in the smallest, and span about a quarter of it. */
function countLevels(width: number, height: number) {
  const fits = Math.floor(Math.log2(Math.floor(Math.min(width, height) / PATCH)));
  return 1 + Math.min(fits, Math.floor(Math.log2(Math.max(width, height) / (4 * PATCH)) + 0.5));
}

/** Where each pixel of the first picture goes in the second. Both are grey, from 0 to 255. */
export function measureFlow(first: Grid, second: Grid): Flow {
  const levels = [prepareLevel(first, second)];
  for (let left = countLevels(first.width, first.height) - 1; left > 0; left -= 1) {
    const larger = levels[0];
    if (larger) levels.unshift(prepareLevel(halve(larger.first), halve(larger.second)));
  }
  let flow: Flow = { x: createGrid(1, 1), y: createGrid(1, 1) };
  for (const level of levels) {
    const { width, height } = level.first;
    // The smallest level starts from no movement, and each later one from twice what the last one found.
    const start = { x: enlarge(flow.x, width, height, 2), y: enlarge(flow.y, width, height, 2) };
    flow = refineFlow(level.first, level.second, spread(level, searchPatches(level, start)));
  }
  return flow;
}
