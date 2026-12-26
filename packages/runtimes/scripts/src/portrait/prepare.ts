import { mkdir, rm } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

import { PIXELS, WIDTH, type Rect } from "@bradenm/portrait-dots/frame";
import { gelatoStory } from "@bradenm/portrait-dots/gelato-story";
import { emptySheet, readSheet, writeSheet } from "@bradenm/portrait-dots/story-sheet";

import { fingerprint, replaceFile } from "../command-line/files";
import { paths } from "../command-line/paths";
import { blur, plane, type Plane } from "./blur";
import { placeFigure } from "./place";
import { halfSize, readStoryTones } from "./story-tones";
import { readTones } from "./tones";

/** Squares in the sheet of cups: six stages, then where they apply. */
const CUPS_ACROSS = 4;
const CUPS_DOWN = 2;
/** AVIF quality. The dots hide what is lost, so this is as low as it goes before they change. */
const STORY_PICTURES = ["mouth", "arm", "cup", "ending"] as const;
const QUALITY = { body: 42, mouth: 40, cup: 38, ending: 42 };

interface Grey {
  readonly tones: Float32Array;
  readonly width: number;
}

/** Fills whatever never shows with what is beside it, so that it costs nothing to keep. */
function fillUnseen(tones: Plane, seen: Plane): Plane {
  const filled = plane((pixel) => (seen[pixel] ? (tones[pixel] ?? 0) : 0));
  const known = seen.slice();
  const source = filled.slice();
  for (const sigma of [2, 5, 14, 40]) {
    const sums = blur(source, sigma);
    const weights = blur(seen, sigma);
    for (let pixel = 0; pixel < PIXELS; pixel += 1) {
      const weight = weights[pixel] ?? 0;
      if (known[pixel] || weight <= 0.02) continue;
      filled[pixel] = (sums[pixel] ?? 0) / weight;
      known[pixel] = 1;
    }
  }
  return plane((pixel) => (known[pixel] ? (filled[pixel] ?? 0) : 0.5));
}

function crop(tones: Plane, [left, top, width, height]: Rect): Grey {
  const cropped = new Float32Array(width * height);
  for (let row = 0; row < height; row += 1) {
    const start = (top + row) * WIDTH + left;
    cropped.set(tones.subarray(start, start + width), row * width);
  }
  return { tones: cropped, width };
}

/** Lays pictures of one size out in a grid, left to right and then down. */
function layOut(pictures: readonly Grey[], across: number, down: number): Grey {
  const width = pictures[0]?.width ?? 0;
  const height = (pictures[0]?.tones.length ?? 0) / width;
  const tones = new Float32Array(width * across * height * down);
  for (const [index, picture] of pictures.entries()) {
    const left = (index % across) * width;
    const top = Math.floor(index / across) * height;
    for (let row = 0; row < height; row += 1) {
      tones.set(picture.tones.subarray(row * width, (row + 1) * width), (top + row) * width * across + left);
    }
  }
  return { tones, width: width * across };
}

/** An area that ends before its picture does, so nothing beside it in the sheet can bleed in. */
function clearEdges({ tones, width }: Grey): Grey {
  const height = tones.length / width;
  return {
    width,
    tones: tones.map((value, index) => {
      const x = index % width;
      const y = Math.floor(index / width);
      return x === 0 || y === 0 || x === width - 1 || y === height - 1 ? 0 : value;
    }),
  };
}

/** Turns a photo into the files that `readFigure` reads in the browser. */
export async function preparePortrait(options: {
  photo?: string | undefined;
  output?: string | undefined;
}): Promise<void> {
  const output = options.output ? path.resolve(options.output) : paths.portrait;
  const source = path.join(paths.images, "portrait");
  await mkdir(output, { recursive: true });
  const save = async (name: keyof typeof QUALITY, { tones, width }: Grey) => {
    const bytes = Uint8Array.from(tones, (value) => Math.max(0, Math.min(255, value * 255 + 0.5)));
    const picture = await sharp(bytes, { raw: { width, height: tones.length / width, channels: 1 } })
      .toColourspace("b-w")
      .avif({ quality: QUALITY[name], effort: 6 })
      .toBuffer();
    await replaceFile(path.join(output, `${name}.avif`), picture);
    console.log(`${name}.avif ${picture.length} bytes ${fingerprint(picture)}`);
  };

  const photo = options.photo ? path.resolve(options.photo) : path.join(source, "portrait.png");
  const { fade, rgba } = await placeFigure(photo);
  const portrait = readTones(rgba);
  let sheet = emptySheet();
  if (options.photo) {
    const ink = fade ? plane((pixel) => (portrait.ink[pixel] ?? 0) * (fade[pixel] ?? 0)) : portrait.ink;
    sheet.shapes.body = halfSize(portrait.inside);
    await save("body", { tones: fillUnseen(ink, portrait.inside), width: WIDTH });
    // The poster tells the gelato's story whenever its pictures are there, so another photo must not keep them.
    await Promise.all(STORY_PICTURES.map((name) => rm(path.join(output, `${name}.avif`), { force: true })));
  } else {
    const story = gelatoStory;
    const tones = await readStoryTones(source, story, portrait);
    const { rect } = story.cup;
    const cupSeen = tones.cupArea.map((value) => (value > 0.02 ? 1 : 0));
    const endingSeen = tones.endingArea.map((value) => (value > 0.02 ? 1 : 0));
    sheet = readSheet(await Bun.file(path.join(source, "motion.bin")).bytes());
    sheet.shapes.body = halfSize(tones.inside);
    await save("body", { tones: fillUnseen(tones.body, tones.inside), width: WIDTH });
    await save("mouth", crop(fillUnseen(tones.mouth, tones.inside), story.mouth.rect));
    const stages = tones.cups.map((cup) => crop(fillUnseen(cup, cupSeen), rect));
    await save("cup", layOut([...stages, crop(tones.cupArea, rect)], CUPS_ACROSS, CUPS_DOWN));
    const face = crop(fillUnseen(tones.ending, endingSeen), story.ending.rect);
    await save("ending", layOut([face, clearEdges(crop(tones.endingArea, story.ending.rect))], 2, 1));
    await replaceFile(path.join(output, "arm.avif"), await Bun.file(path.join(source, "arm.avif")).bytes());
  }
  const bytes = writeSheet(sheet);
  await replaceFile(path.join(output, "figure.bin"), bytes);
  console.log(`figure.bin ${bytes.length} bytes`);
}
