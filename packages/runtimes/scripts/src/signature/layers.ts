import { mkdir } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

import { SIGNATURE_STROKES } from "@bradenm/signature/strokes";

import { artifacts, paths } from "../command-line/paths";
import { clearPaper } from "./cutout";

const WIDTH = 2000;
const HEIGHT = 667;
const SITE_SIZE = { width: 1000, height: 334 };
const ARTWORK = { raw: { width: WIDTH, height: HEIGHT, channels: 4 } } as const;
const LETTERING = path.join(paths.signature, "lettering.webp");
const LANDSCAPE = path.join(paths.signature, "landscape.webp");

function readArtwork(source: string | Buffer) {
  return sharp(source).ensureAlpha().raw().toBuffer();
}

/** Keeps only what the pen paths pass over, and marks the ink that they miss. */
async function exportLettering(evidence: string) {
  const strokes = SIGNATURE_STROKES.map(
    ({ d, width }) =>
      `<path d="${d}" stroke-width="${width}" fill="none" stroke="white" stroke-linecap="round" stroke-linejoin="round"/>`,
  ).join("");
  const mask = await readArtwork(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 1000 334">${strokes}</svg>`,
    ),
  );
  const original = await readArtwork(path.join(paths.images, "signature.webp"));
  const lettering = Buffer.from(original);
  const misses = Buffer.alloc(original.length);
  let inkPixels = 0;
  let missedPixels = 0;
  for (let offset = 0; offset < original.length; offset += 4) {
    const x = (offset / 4) % WIDTH;
    const y = Math.floor(offset / 4 / WIDTH);
    const [red = 0, green = 0, blue = 0, alpha = 0] = original.subarray(offset, offset + 4);
    const high = Math.max(red, green, blue);
    const ink = high < 96 && high - Math.min(red, green, blue) < 16;
    const drawing = (x < 565 && y > 305) || (x > 1635 && y > 340);
    const covered = (mask[offset + 3] ?? 0) / 255;
    lettering[offset + 3] = !drawing || ink ? Math.round(alpha * covered) : 0;

    if (drawing || x >= 1735 || alpha <= 128 || !ink) continue;
    inkPixels += 1;
    if (covered >= 0.5) continue;
    missedPixels += 1;
    misses[offset] = 255;
    misses[offset + 3] = 255;
  }
  const { width, height } = SITE_SIZE;
  await sharp(lettering, ARTWORK).resize(width, height).webp({ lossless: true }).toFile(LETTERING);
  await sharp(misses, ARTWORK).resize(width, height).png().toFile(path.join(evidence, "missed-ink.png"));
  console.log({ inkPixels, missedPixels, coverage: 1 - missedPixels / inkPixels });
}

async function exportLandscape() {
  const { data, info } = await sharp(path.join(paths.images, "signature/landscape-generated.png"))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  clearPaper({ data, width: info.width, height: info.height }, (...colour) => Math.min(...colour) >= 236);
  const cutout = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .trim({ threshold: 12 })
    .resize(275, 133, { fit: "fill" })
    .png()
    .toBuffer();
  await sharp({ create: { ...SITE_SIZE, channels: 4, background: "#00000000" } })
    .composite([{ input: cutout, left: 7, top: 151 }])
    .webp({ lossless: true })
    .toFile(LANDSCAPE);
}

/** Separates the signature's lettering and landscape, and leaves a picture of how they go back together. */
export async function exportLayers(): Promise<void> {
  const evidence = artifacts(undefined, "signature");
  await mkdir(evidence, { recursive: true });
  await Promise.all([exportLettering(evidence), exportLandscape()]);
  await sharp(LANDSCAPE)
    .composite([{ input: LETTERING }])
    .flatten({ background: "#fff" })
    .png()
    .toFile(path.join(evidence, "layers.png"));
  console.log(`Compare the result with the original: ${evidence}`);
}
