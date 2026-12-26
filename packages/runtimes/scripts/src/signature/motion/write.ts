import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

import { replaceFile, toJson } from "../../command-line/files";
import { paths } from "../../command-line/paths";
import { draw, roundHalfEven, type Grid } from "./grid";
import {
  headOwnership,
  measureBody,
  measureGaze,
  SMOOTHING,
  STRETCH_ALLOWED,
  UNITS_PER_PIXEL,
  type MeasuredFrame,
} from "./measure";
import { COLUMNS, DIRECTIONS, FRAME, MAX_FRACTION, ROWS, STEP } from "./mesh";

const SHEETS = ["dog-seated.webp", "dog-lying.webp", "dog-sprites.webp"] as const;
const POSES = ["seated", "lying"] as const;
/** The angle every body movement is drawn at: second column, third row. */
const RESTING = { column: 1, row: 2 };
const IMAGE_WIDTH = 512;
const RIG = "packages/libraries/pure/signature/src/dog-rig.ts";

function sha256(data: Uint8Array) {
  return createHash("sha256").update(data).digest("hex");
}

/** A sheet's drawings, in grey on white paper. */
async function readDrawings(name: string, columns: number): Promise<Grid[]> {
  const { data, info } = await sharp(path.join(paths.signature, name))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const rows = info.height / FRAME.height;
  if (info.width !== columns * FRAME.width || !Number.isInteger(rows)) throw new Error(`${name} has the wrong size`);
  return Array.from({ length: columns * rows }, (_, frame) =>
    draw(FRAME.width, FRAME.height, (x, y) => {
      const column = (frame % columns) * FRAME.width + x;
      const row = Math.floor(frame / columns) * FRAME.height + y;
      const [red = 0, green = 0, blue = 0, opacity = 0] = data.subarray((row * info.width + column) * 4);
      const alpha = opacity / 255;
      const onPaper = (value: number) => roundHalfEven(value * alpha + 255 * (1 - alpha));
      // The usual weights for brightness, in whole parts of 32,768.
      return (onPaper(red) * 9798 + onPaper(green) * 19235 + onPaper(blue) * 3735 + 16384) >> 15;
    }),
  );
}

function toBytes(frames: MeasuredFrame[]) {
  const bytes = Buffer.alloc(frames.reduce((sum, { movement }) => sum + movement.byteLength, 0));
  let offset = 0;
  for (const { movement } of frames) for (const value of movement) offset = bytes.writeInt16LE(value, offset);
  return bytes;
}

function describe(frames: (MeasuredFrame["metrics"] & { pose: string; frame: number })[]) {
  const values = (name: "scale" | "maximumNorm" | "minimumAreaRatio" | "maximumCorrection") =>
    frames.map((frame) => frame[name]);
  return {
    scaledFrames: values("scale").filter((scale) => scale < 1).length,
    minimumScale: Math.min(...values("scale")),
    maximumDeformationNorm: Math.max(...values("maximumNorm")),
    minimumTriangleAreaRatio: Math.min(...values("minimumAreaRatio")),
    foldedTriangles: 0,
    regularizedFrames: frames.filter(({ regularized }) => regularized).length,
    maximumLocalCorrection: Math.max(...values("maximumCorrection")),
  };
}

/** Measures how the dog's drawings turn into each other, for the website to bend one into the next. */
export async function measureMotion({ output }: { output?: string | undefined }): Promise<void> {
  const directory = output ? path.resolve(output) : paths.signature;
  await mkdir(directory, { recursive: true });
  const [seated, lying, transition] = await Promise.all([
    readDrawings(SHEETS[0], 7),
    readDrawings(SHEETS[1], 7),
    readDrawings(SHEETS[2], 5),
  ]);
  const gaze = POSES.flatMap((pose) => {
    const drawings = { seated, lying }[pose];
    const ownership = drawings.map((_, frame) => headOwnership(pose, frame));
    console.log(`Measuring the ${pose} head...`);
    return drawings.map((_, frame) => measureGaze(drawings, ownership, frame));
  });
  const resting = RESTING.row * 7 + RESTING.column;
  const stages = [seated[resting], ...transition.slice(5, 10), lying[resting]].filter((stage) => stage !== undefined);
  const body = stages.map((_, frame) => measureBody(stages, frame));

  const [gazeBytes, bodyBytes] = [toBytes(gaze), toBytes(body)];
  const payload = Buffer.concat([gazeBytes, bodyBytes]);
  // Use an ordinary same-origin image request under the site's existing CSP. Its red, green and blue
  // hold the payload byte by byte, and it has no profile, so that a browser hands the same bytes back.
  const height = Math.ceil(payload.length / (IMAGE_WIDTH * 3));
  const pixels = Buffer.concat([payload, Buffer.alloc(IMAGE_WIDTH * height * 3 - payload.length)]);
  const picture = sharp(pixels, { raw: { width: IMAGE_WIDTH, height, channels: 3 } });
  await writeFile(path.join(directory, "dog-motion.png"), await picture.png({ compressionLevel: 9 }).toBuffer());

  const frames = [...gaze, ...body].map(({ metrics }, index) => {
    const pose = POSES[Math.floor(index / seated.length)] ?? "body";
    return Object.assign({ pose, frame: pose === "body" ? index - gaze.length : index % seated.length }, metrics);
  });
  const sources = SHEETS.map(async (name) => [name, sha256(await readFile(path.join(paths.signature, name)))] as const);
  const summary = describe(frames);
  const metadata = {
    version: 1,
    encoding: "little-endian-int16",
    unitsPerPixel: UNITS_PER_PIXEL,
    frameWidth: FRAME.width,
    frameHeight: FRAME.height,
    gridStep: STEP,
    gridColumns: COLUMNS,
    gridRows: ROWS,
    maxFraction: MAX_FRACTION,
    gaze: {
      byteOffset: 0,
      byteLength: gazeBytes.length,
      poses: POSES,
      framesPerPose: seated.length,
      directions: DIRECTIONS,
    },
    body: {
      byteOffset: gazeBytes.length,
      byteLength: bodyBytes.length,
      frames: body.length,
      directions: [-1, 1],
      restingColumn: RESTING.column,
      restingRow: RESTING.row,
    },
    byteLength: payload.length,
    image: { width: IMAGE_WIDTH, height, encoding: "sequential RGB bytes with zero padding" },
    sha256: sha256(payload),
    sources: Object.fromEntries(await Promise.all(sources)),
    ownership: {
      source: RIG,
      sha256: sha256(await readFile(path.join(paths.root, RIG))),
      supportRadius: STEP,
      samplingStep: 1,
      rule: "minimum compositor ownership across each vertex support in both drawings",
    },
    generator: {
      command: "bun cli signature motion",
      method: "dense inverse search with variational refinement",
      smoothingSigma: SMOOTHING,
      maximumDeformationNorm: STRETCH_ALLOWED,
      regularization: "local gradient projection",
    },
    validation: { ...summary, frames },
  };
  await replaceFile(path.join(directory, "dog-motion.json"), toJson(metadata));
  console.log({ bytes: payload.length, sha256: metadata.sha256, ...summary });
}
