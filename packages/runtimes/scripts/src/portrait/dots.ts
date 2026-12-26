import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

import { replaceFile, toJson } from "../command-line/files";
import { paths } from "../command-line/paths";
import { COLUMNS, matchPair, prepare, ROWS, type PairReport } from "./dot-matching";
import { MOTION, PACKED } from "./places";

const FRAMES = 48;
const WIDTH = 1200;
const HEIGHT = 800;
/** Colour on the left of each packed frame and its matte on the right, three bytes a pixel. */
const FRAME_BYTES = WIDTH * 2 * HEIGHT * 3;
const TILES = { across: 8, down: 6 };
const ATLAS_WIDTH = COLUMNS * TILES.across;

async function decode(video: string) {
  const child = Bun.spawn(["ffmpeg", "-v", "error", "-i", video, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], {
    stderr: "inherit",
  });
  const [output, code] = await Promise.all([new Response(child.stdout).arrayBuffer(), child.exited]);
  if (code !== 0) throw new Error(`ffmpeg stopped with code ${code}`);
  const bytes = new Uint8Array(output);
  if (bytes.length !== FRAME_BYTES * FRAMES) throw new Error(`Expected ${FRAMES} frames of ${WIDTH * 2}×${HEIGHT}`);
  return bytes;
}

function unpack(packed: Uint8Array) {
  const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
  const matte = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    const row = y * WIDTH * 6;
    rgb.set(packed.subarray(row, row + WIDTH * 3), y * WIDTH * 3);
    for (let x = 0; x < WIDTH; x++) matte[y * WIDTH + x] = packed[row + (WIDTH + x) * 3] ?? 0;
  }
  return { rgb, matte };
}

/** Works out where each dot goes between one frame and the next, and writes the map that the renderer reads. */
export async function matchDots(): Promise<void> {
  const video = path.join(PACKED, "portrait-packed.mp4");
  const [bytes, support] = await Promise.all([
    decode(video),
    sharp(path.join(PACKED, "prop-support.png")).extractChannel(0).raw().toBuffer(),
  ]);
  const frames = Array.from({ length: FRAMES }, (_, index) =>
    prepare(unpack(bytes.subarray(index * FRAME_BYTES, (index + 1) * FRAME_BYTES)), support),
  );
  const atlas = Buffer.alloc(ATLAS_WIDTH * ROWS * TILES.down * 4, 255);
  const pairs: PairReport[] = [];
  for (const [index, frame] of frames.entries()) {
    const next = frames[(index + 1) % FRAMES];
    if (!next) throw new Error("Every frame has one after it");
    const { codes, report } = matchPair(frame, next, index);
    pairs.push(report);
    const left = (index % TILES.across) * COLUMNS;
    const top = Math.floor(index / TILES.across) * ROWS;
    for (const [id, code] of codes.entries()) {
      const at = ((top + Math.floor(id / COLUMNS)) * ATLAS_WIDTH + left + (id % COLUMNS)) * 4;
      atlas[at] = code & 255;
      atlas[at + 1] = (code >> 8) & 255;
      atlas[at + 2] = (code >> 16) & 255;
    }
    if (index % 8 === 7) console.log(`Matched ${index + 1} of ${FRAMES} pairs`);
  }
  const sharpPairs = pairs.flatMap(({ pair, transport }) => (transport ? [] : [pair]));
  const png = await sharp(atlas, { raw: { width: ATLAS_WIDTH, height: ROWS * TILES.down, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  await replaceFile(path.join(PACKED, "portrait-correspondence.png"), png);
  await replaceFile(
    path.join(MOTION, "interpolation/dots.json"),
    toJson({
      source: path.relative(paths.root, video),
      sourceSHA256: createHash("sha256")
        .update(await readFile(video))
        .digest("hex"),
      sharpPairs,
      pairs,
    }),
  );
  console.log(`Pairs that cut instead of gliding: ${sharpPairs.join(", ")}`);
  console.log("If those changed, update SHARP_SOURCE_PAIRS in typogravure-renderer.ts to match.");
}
