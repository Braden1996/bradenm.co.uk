// Prototype: the Python bake, in TypeScript. Needs Bun and ffmpeg.
//   bun touchdesigner/scripts/bake-portrait-correspondence.ts OUT_DIRECTORY
// Its command line moves to the repo's Stricli tool if this replaces the Python.
import path from "node:path";

import sharp from "sharp";

import { COLUMNS, matchPair, prepare, ROWS, type PairReport } from "./lib/correspondence";

const ROOT = path.resolve(import.meta.dir, "../..");
const PACKED = path.join(ROOT, "packages/runtimes/website/src/images/about-motion/packed");
const out = path.resolve(Bun.argv[2] ?? path.join(ROOT, "artifacts/portrait-correspondence"));
const FRAMES = 48;
const WIDTH = 1200;
const HEIGHT = 800;

const support = await sharp(path.join(PACKED, "prop-support.png")).extractChannel(0).raw().toBuffer();
const decoder = Bun.spawnSync(
  ["ffmpeg", "-v", "error", "-i", path.join(PACKED, "portrait-packed.mp4"), "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
  { maxBuffer: 2 ** 31 },
);
const frameBytes = WIDTH * 2 * HEIGHT * 3;
if (!decoder.success || decoder.stdout.length !== frameBytes * FRAMES)
  throw new Error(`Could not decode 48 packed frames: ${decoder.stderr.toString()}`);

const frames = Array.from({ length: FRAMES }, (_, index) => {
  const packed = decoder.stdout.subarray(index * frameBytes, (index + 1) * frameBytes);
  const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
  const matte = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    const row = y * WIDTH * 6;
    rgb.set(packed.subarray(row, row + WIDTH * 3), y * WIDTH * 3);
    for (let x = 0; x < WIDTH; x++) matte[y * WIDTH + x] = packed[row + (WIDTH + x) * 3];
  }
  return prepare({ rgb, matte }, support);
});

const atlas = Buffer.alloc(COLUMNS * 8 * ROWS * 6 * 4, 255);
const reports: PairReport[] = [];
for (const [index, frame] of frames.entries()) {
  const { codes, report } = matchPair(frame, frames[(index + 1) % FRAMES], index);
  reports.push(report);
  for (const [id, code] of codes.entries()) {
    const x = (index % 8) * COLUMNS + (id % COLUMNS);
    const y = Math.floor(index / 8) * ROWS + Math.floor(id / COLUMNS);
    const at = (y * COLUMNS * 8 + x) * 4;
    atlas[at] = code & 255;
    atlas[at + 1] = (code >> 8) & 255;
    atlas[at + 2] = (code >> 16) & 255;
  }
  console.log(
    index,
    report.visibleMatchedFraction.toFixed(3),
    report.movingRegionMatchedFraction.toFixed(3),
    report.denseForwardBackwardP95SourcePixels.toFixed(2),
    report.transport ? "" : "sharp",
  );
}
await sharp(atlas, { raw: { width: COLUMNS * 8, height: ROWS * 6, channels: 4 } })
  .png({ compressionLevel: 9 })
  .toFile(path.join(out, "correspondence.png"));
await Bun.write(path.join(out, "report.json"), `${JSON.stringify(reports, null, 2)}\n`);
