import { writeFile } from "node:fs/promises";
import path from "node:path";

import sharp, { type Sharp } from "sharp";

import { fingerprint, replaceFile, toJson } from "../../command-line/files";
import { COVERS, describeImage, MANIFEST, readManifest, type Cover } from "./manifest";
import type { RawImage } from "./page-curl";
import { loadUpscaler, MODEL, SCALE } from "./upscaler";

/** Scans shorter than this are redrawn. */
const SMALL = 1000;
const TARGET_HEIGHT = 1200;
// A cover whose brightest pixels fall below DIM was underexposed; bring them up to LIT.
const DIM = 185;
const LIT = 228;
// Shops are sent the artwork itself, so a dark cover from one of them is meant to be dark.
const ARTWORK = new Set(["apple-books", "google-books"]);

/** Pixels to take off the left, top, right and bottom. */
type Trim = [number, number, number, number];

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

async function readPixels(picture: Sharp): Promise<RawImage> {
  const { data, info } = await picture.toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

function toSharp({ data, width, height }: RawImage) {
  return sharp(data, { raw: { width, height, channels: 3 } });
}

/** How much to brighten a photographed cover so that its lightest parts are light. */
export function exposure({ data, channels }: RawImage): number {
  const brightness = Array.from({ length: data.length / channels }, (_, pixel) =>
    Math.max(...data.subarray(pixel * channels, (pixel + 1) * channels)),
  ).toSorted((left, right) => left - right);
  const brightest = brightness[Math.round((brightness.length - 1) * 0.995)] ?? 255;
  return brightest < DIM ? Math.round(Math.min(2, LIT / Math.max(1, brightest)) * 100) / 100 : 1;
}

/**
 * How much drawn frame to trim from each side. Some shops draw a hairline round
 * their scans, which reads as a black border on a book.
 */
export function frame({ data, width, height, channels }: RawImage): Trim {
  const grey = (x: number, y: number) => {
    const at = (y * width + x) * channels;
    return Math.round((data[at] ?? 0) * 0.299 + (data[at + 1] ?? 0) * 0.587 + (data[at + 2] ?? 0) * 0.114);
  };
  const measure = (length: number, sample: (along: number, depth: number) => number) => {
    let found = 0;
    for (let depth = 0; depth < Math.max(2, Math.round(width * 0.015)); depth += 1) {
      const line = Array.from({ length }, (_, along) => sample(along, depth));
      // A drawn line is even along its length and darker than the cover just inside it.
      const step = line.map((value, along) => sample(along, depth + 3) - value).toSorted((left, right) => left - right);
      const mean = line.reduce((sum, value) => sum + value, 0) / length;
      const spread = Math.sqrt(line.reduce((sum, value) => sum + (value - mean) ** 2, 0) / length);
      const median = ((step[Math.floor((length - 1) / 2)] ?? 0) + (step[Math.floor(length / 2)] ?? 0)) / 2;
      const darker = step.filter((value) => value > 25).length / length;
      // One more than the line, for the pixels compression has smeared it into.
      if (spread < 30 && median > 25 && darker > 0.6) found = depth + 2;
    }
    return found;
  };
  const sides: Trim = [
    measure(height, (along, depth) => grey(depth, along)),
    measure(width, (along, depth) => grey(along, depth)),
    measure(height, (along, depth) => grey(width - 1 - depth, along)),
    measure(width, (along, depth) => grey(along, height - 1 - depth)),
  ];
  // Resizing can lose a side or two of a frame. A dark edge on one side alone belongs to the cover.
  return sides.filter((side) => side > 0).length >= 2 ? sides : [0, 0, 0, 0];
}

/** Redraws a scan, trusting the model less the less it had to go on. */
async function redraw(scan: RawImage, upscale: (scan: RawImage) => Promise<RawImage>): Promise<RawImage> {
  const height = Math.min(TARGET_HEIGHT, scan.height * SCALE);
  const size = { width: Math.round((scan.width * height) / scan.height), height, fit: "fill" } as const;
  const [plain, drawn] = await Promise.all([
    readPixels(toSharp(scan).resize(size)),
    upscale(scan).then((print) => readPixels(toSharp(print).resize(size))),
  ]);
  // Below about 200px the lettering is a guess, so most of what shows is still the scan.
  const trust = 0.4 + 0.52 * clamp((scan.height - 180) / (450 - 180), 0, 1);
  const data = plain.data.map((value, at) => Math.round(value + ((drawn.data[at] ?? value) - value) * trust));
  return { ...plain, data };
}

interface Job {
  readonly key: string;
  readonly cover: Cover;
  readonly original: { filename: string; width: number; height: number };
  readonly gain: number;
  readonly trim: Trim;
}

/** What a cover still needs, if anything. */
async function plan(key: string, cover: Cover): Promise<Job[]> {
  const original = cover.scan ?? cover;
  if (original.height / original.width < 1.15) return [];
  const scan = sharp(path.join(COVERS, original.filename));
  const thumbnail = readPixels(scan.clone().resize({ width: 150, height: 225, fit: "fill", kernel: "cubic" }));
  const gain = ARTWORK.has(cover.provider) ? 1 : exposure(await thumbnail);
  const trim = frame(await readPixels(scan));
  const done = cover.scan && trim.every((side, index) => side === (cover.scan?.trimmed?.[index] ?? 0));
  const needed = original.height < SMALL || gain > 1 || trim.some((side) => side > 0);
  return !done && needed ? [{ key, cover, original, gain, trim }] : [];
}

async function enhance(job: Job, upscale: (scan: RawImage) => Promise<RawImage>): Promise<Cover> {
  const { cover, original, gain, trim } = job;
  const [left, top, right, bottom] = trim;
  const trimmed = trim.some((side) => side > 0);
  const scan = await readPixels(
    sharp(path.join(COVERS, original.filename)).extract({
      left,
      top,
      width: original.width - left - right,
      height: original.height - top - bottom,
    }),
  );
  const enlarged = scan.height < SMALL;
  const print = enlarged ? await redraw(scan, upscale) : scan;
  const lit = { ...print, data: print.data.map((value) => Math.min(255, Math.round(value * gain))) };
  const bytes = await toSharp(lit).webp({ quality: 84, effort: 6 }).toBuffer();
  const filename = original.filename.replace(/\.[a-f0-9]{12}\.webp$/, `.${fingerprint(bytes)}.webp`);
  await writeFile(path.join(COVERS, filename), bytes);
  // Sizes already cut from a scan that needed neither light nor trimming still match it.
  const kept = gain === 1 && !trimmed;
  return {
    ...cover,
    ...describeImage(filename, print),
    candidates: kept ? cover.candidates.filter((copy) => copy.filename !== original.filename) : [],
    scan: {
      filename: original.filename,
      width: original.width,
      height: original.height,
      enlargedWith: enlarged ? MODEL : null,
      exposure: gain,
      ...(trimmed && { trimmed: trim }),
    },
  };
}

/**
 * Makes cover scans stand up to being held: redraws the small ones, develops the
 * dim ones and trims drawn frames. Nothing is generated beyond that: no scan, no
 * cover. The scan is kept beside the result, so a better one can replace both.
 */
export async function enhanceCovers({ only }: { only?: string | undefined }): Promise<void> {
  const manifest = await readManifest();
  const wanted = Object.entries(manifest.covers).filter(
    ([, cover]) => !only || cover.title.toLowerCase().includes(only.toLowerCase()),
  );
  const jobs: Job[] = [];
  for (const [key, cover] of wanted) jobs.push(...(await plan(key, cover)));
  if (jobs.length === 0) {
    console.log(`Nothing to enhance in ${wanted.length} covers.`);
    return;
  }
  const upscale = await loadUpscaler();
  for (const [index, job] of jobs.entries()) {
    const cover = await enhance(job, upscale);
    manifest.covers[job.key] = cover;
    // Saved after each one, because a small scan takes a while to redraw.
    await replaceFile(MANIFEST, toJson(manifest));
    console.log(`${index + 1}/${jobs.length} ${cover.title} ${cover.width}x${cover.height}`);
  }
  console.log("Run `bun cli bookshelf covers` to cut the smaller sizes, then `bun cli bookshelf atlas`.");
}
