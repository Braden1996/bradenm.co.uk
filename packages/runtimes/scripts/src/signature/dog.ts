import path from "node:path";

import sharp from "sharp";

import { RIG_HEIGHT as HEIGHT, RIG_WIDTH as WIDTH, rigDogFrames } from "@bradenm/signature/dog-rig";

import { paths } from "../command-line/paths";
import { clearPaper, keepLargest } from "./cutout";

const SOURCES = path.join(paths.images, "signature");
const CANVAS = { raw: { width: WIDTH, height: HEIGHT, channels: 4 } } as const;
const CLEAR = { channels: 4, background: "#00000000" } as const;
/** Where every dog's feet stand. */
const GROUND = 340;

/** Left, top, width and height. */
type Region = readonly [number, number, number, number];
type Size = readonly [number, number];

interface Sheet {
  /** One drawing for the whole sheet, or one for each row. */
  readonly sources: readonly string[];
  readonly regions: readonly Region[];
  readonly columns: number;
  /** The size a frame is drawn at, given the size it was cut out at. */
  readonly size: (frame: number, cutout: Size) => Size;
}

function isPaper(...colour: [number, number, number]) {
  const darkest = Math.min(...colour);
  return darkest >= 218 && Math.max(...colour) - darkest <= 28;
}

async function cutOut(source: string, [left, top, width, height]: Region) {
  const { data, info } = await sharp(source)
    .extract({ left, top, width, height })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const artwork = { data, width: info.width, height: info.height };
  // Flood only pale pixels connected to the outer background, preserving
  // the enclosed white chest. The website blends the remaining edge into paper.
  clearPaper(artwork, isPaper);
  // Some source gutters contain a detached tail or grass from a neighbour.
  // Keep the connected dog before measuring its bounds; otherwise that
  // unrelated fragment changes the size and anchor of the entire drawing.
  keepLargest(artwork);
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .trim({ threshold: 12 })
    .png()
    .toBuffer({ resolveWithObject: true });
}

/** Cuts each frame out of its drawing and stands it on the ground, in the middle of its own canvas. */
function standFrames({ sources, regions, columns, size }: Sheet) {
  return Promise.all(
    regions.map(async (region, frame) => {
      const source = sources[Math.floor(frame / columns)] ?? sources[0];
      if (!source) throw new Error("A sheet needs a drawing");
      const { data, info } = await cutOut(path.join(SOURCES, source), region);
      const [width, height] = size(frame, [info.width, info.height]);
      const sprite = await sharp(data).resize(width, height, { fit: "fill" }).png().toBuffer();
      return sharp({ create: { width: WIDTH, height: HEIGHT, ...CLEAR } })
        .composite([{ input: sprite, left: Math.round((WIDTH - width) / 2), top: GROUND - height }])
        .raw()
        .toBuffer();
    }),
  );
}

/** Lays frames out in regular cells at half their size, which is what the website draws from. A missing one is blank. */
async function writeSheet(name: string, frames: readonly (Uint8Array | undefined)[], columns: number) {
  const [width, height] = [WIDTH / 2, HEIGHT / 2];
  const layers = await Promise.all(
    frames.map(async (frame, index) => {
      if (!frame) return [];
      const input = await sharp(frame, CANVAS).resize(width, height).png().toBuffer();
      return [{ input, left: (index % columns) * width, top: Math.floor(index / columns) * height }];
    }),
  );
  const rows = Math.ceil(frames.length / columns);
  const sheet = await sharp({ create: { width: width * columns, height: height * rows, ...CLEAR } })
    .composite(layers.flat())
    .png()
    .toBuffer();
  await sharp(sheet).webp({ lossless: true, effort: 6 }).toFile(path.join(paths.signature, name));
}

function spans(edges: readonly number[]) {
  return edges.slice(1).map((edge, index) => [edges[index] ?? 0, edge - (edges[index] ?? 0)] as const);
}

function gridRegions(columns: readonly number[], rows: readonly number[]): Region[] {
  return spans(rows).flatMap(([top, height]) =>
    spans(columns).map(([left, width]): Region => [left, top, width, height]),
  );
}

// Read the actual blank gutters; generated image dimensions need not match
// the dimensions requested in the prompt. Runtime sheets use regular cells.
const TRANSITION: Sheet = {
  sources: ["dog-generated.png"],
  columns: 5,
  regions: [
    [60, 25, 300, 360],
    [387, 25, 270, 360],
    [659, 25, 300, 360],
    [990, 25, 280, 360],
    [1286, 25, 320, 360],
    [30, 402, 315, 280],
    [348, 402, 300, 280],
    [645, 402, 318, 280],
    [975, 402, 315, 280],
    [1290, 402, 317, 280],
    [40, 708, 330, 239],
    [370, 708, 292, 239],
    [675, 708, 310, 239],
    [994, 708, 298, 239],
    [1293, 708, 317, 239],
  ],
  // The generator compressed the transition row vertically. Restore
  // intermediate heights between the seated and resting endpoints.
  size: (frame, [width, height]) =>
    (
      [
        [225, 258],
        [231, 233],
        [237, 210],
        [243, 185],
        [248, 170],
      ] as const
    )[frame - 5] ?? [Math.round(width * 0.82), Math.round(height * 0.82)],
};

const LYING: Sheet = {
  sources: ["dog-lying-generated.png"],
  columns: 7,
  regions: gridRegions([0, 240, 445, 648, 850, 1053, 1255, 1484], [0, 238, 436, 637, 833, 1060]),
  size: (frame) => [248, [197, 189, 180, 173][Math.floor(frame / 7)] ?? 166],
};

const SEATED: Sheet = {
  sources: ["up-30", "up-15", "level", "down-15", "down-30"].map((name) => `dog-seated-rows/${name}.png`),
  columns: 7,
  regions: [
    ...gridRegions([0, 313, 621, 931, 1241, 1551, 1862, 2172], [0, 724]),
    ...gridRegions([0, 310, 621, 931, 1241, 1551, 1862, 2172], [0, 724]),
    ...gridRegions([0, 312, 627, 931, 1241, 1551, 1862, 2172], [0, 724]),
    ...gridRegions([0, 259, 508, 760, 1014, 1267, 1521, 1774], [0, 887]),
    ...gridRegions([0, 320, 627, 931, 1241, 1551, 1862, 2172], [0, 724]),
  ],
  size: (frame) => [224, [282, 276, 270, 262][Math.floor(frame / 7)] ?? 253],
};

/** Cuts the dog's drawings into the sheets the website animates. */
export async function exportDog(): Promise<void> {
  const transition = await standFrames(TRANSITION);
  // The first drawing of each pose lends its body to every angle of the head.
  const [seatedBody, lyingBody] = [transition[0], transition[10]];
  if (!seatedBody || !lyingBody) throw new Error("The dog's drawing has no body to share");
  // Only the lowering itself is drawn from here. Both ends of it come from the other two sheets.
  const lowering = transition.map((frame, index) => (Math.floor(index / 5) === 1 ? frame : undefined));
  await writeSheet("dog-sprites.webp", lowering, 5);
  await writeSheet("dog-lying.webp", rigDogFrames(await standFrames(LYING), lyingBody, "lying"), 7);
  await writeSheet("dog-seated.webp", rigDogFrames(await standFrames(SEATED), seatedBody, "seated"), 7);
}
