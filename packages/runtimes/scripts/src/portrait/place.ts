import sharp from "sharp";

import { HEIGHT, PIXELS, WIDTH } from "@bradenm/portrait-dots/frame";
import { smoothstep } from "@bradenm/portrait-dots/story-pose";

import { plane, type Plane } from "./blur";
import { cutOut, type Cutout } from "./cut-out";

export interface Placed {
  /** The frame, with only the figure in it. */
  readonly rgba: Uint8Array;
  /** How much of the ink to keep, where the photo's own edge cut the figure off. */
  readonly fade?: Plane;
}

/** Room left above the figure, and the most of the frame it may fill from side to side. */
const HEADROOM = 28;
const WIDEST = 1080;
/** How far in from a cut edge the figure thins out. */
const THIN = 130;
/** Fewer solid pixels than this in a row or column is dust. */
const DUST = 2;

async function readCutout(file: string): Promise<Cutout> {
  const { hasAlpha } = await sharp(file).metadata();
  if (!hasAlpha) return cutOut(file);
  const { data, info } = await sharp(file).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { rgba: new Uint8Array(data), width: info.width, height: info.height };
}

/** The first and last positions with more in them than dust. */
function extent(counts: Uint32Array) {
  const first = counts.findIndex((count) => count > DUST);
  if (first === -1) throw new Error("There is no figure in this picture");
  return { first, last: counts.findLastIndex((count) => count > DUST) };
}

function findFigure({ height, rgba, width }: Cutout) {
  const columns = new Uint32Array(width);
  const rows = new Uint32Array(height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((rgba[(y * width + x) * 4 + 3] ?? 0) <= 127) continue;
      columns[x] = (columns[x] ?? 0) + 1;
      rows[y] = (rows[y] ?? 0) + 1;
    }
  }
  return { across: extent(columns), down: extent(rows) };
}

/** Finds the figure in a photo, and stands it in the middle of the frame with its foot on the bottom edge. */
export async function placeFigure(file: string): Promise<Placed> {
  const cutout = await readCutout(file);
  const { height, width } = cutout;
  // One already drawn to fit stays exactly where it is.
  if (width === WIDTH && height === HEIGHT) return { rgba: cutout.rgba };

  const { across, down } = findFigure(cutout);
  const scale = Math.min((HEIGHT - HEADROOM) / (down.last - down.first + 1), WIDEST / (across.last - across.first + 1));
  const scaledWidth = Math.round(width * scale);
  const scaledHeight = Math.round(height * scale);
  const scaled = await sharp(cutout.rgba, { raw: { width, height, channels: 4 } })
    .resize(scaledWidth, scaledHeight, { kernel: "lanczos3", fit: "fill" })
    .raw()
    .toBuffer();
  const left = Math.round(WIDTH / 2 - ((across.first + across.last + 1) / 2) * scale);
  const top = Math.round(HEIGHT - (down.last + 1) * scale);
  const rgba = new Uint8Array(PIXELS * 4);
  for (let y = Math.max(0, top); y < Math.min(HEIGHT, top + scaledHeight); y += 1) {
    const from = Math.max(0, left);
    const to = Math.min(WIDTH, left + scaledWidth);
    const start = (y - top) * scaledWidth - left;
    rgba.set(scaled.subarray((start + from) * 4, (start + to) * 4), (y * WIDTH + from) * 4);
  }

  // Where the photo's own edge cut the figure off, it thins out instead of ending in a ruled line.
  const edges: ((x: number, y: number) => number)[] = [];
  if (across.first < width * 0.01) edges.push((x) => x - left - across.first * scale);
  if (across.last > width * 0.99) edges.push((x) => left + (across.last + 1) * scale - x);
  if (down.first < height * 0.01) edges.push((_x, y) => y - top - down.first * scale);
  const fade = plane((pixel) =>
    edges.reduce((kept, distance) => kept * smoothstep(0, THIN, distance(pixel % WIDTH, Math.floor(pixel / WIDTH))), 1),
  );
  return { rgba, fade };
}
