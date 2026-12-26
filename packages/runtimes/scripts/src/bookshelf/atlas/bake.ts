import { writeFile } from "node:fs/promises";
import path from "node:path";

import type { Page } from "@playwright/test";
import sharp, { type OverlayOptions } from "sharp";

import { ATLAS_SHEET, atlasCoverRegion } from "@bradenm/bookshelf/atlas-sheet";
import { SHELF, SHELF_SLOT } from "@bradenm/bookshelf/atlas-shelf";
import type { loadBookshelfSource } from "@bradenm/bookshelf/bookshelf-source";

import { fingerprint } from "../../command-line/files";
import { paths } from "../../command-line/paths";

export type AtlasBook = ReturnType<typeof loadBookshelfSource>["payload"]["atlas"][number];

export interface BakedBook {
  readonly id: string;
  readonly src: string;
  /** The book as it stands on a phone's shelf. */
  readonly standing: string;
  readonly width: number;
  readonly height: number;
}

interface BakedSheets {
  readonly covers: string;
  readonly previews: string;
  readonly count: number;
}

/** How many books may be compressed behind the one being drawn. */
const ENCODING_AHEAD = 8;

function ease(distance: number, over: number) {
  const at = Math.min(1, Math.max(0, distance / over));
  return at * at * (3 - 2 * at);
}

function pixels(data: string) {
  return Buffer.from(data.split(",")[1] ?? "", "base64");
}

/** The shadow runs on further than the picture does, so it is let fade out at the picture's edges. */
async function feather(png: Buffer) {
  const { width, height } = SHELF.pixels;
  const { data } = await sharp(png)
    .resize(width, height, { kernel: "lanczos3" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const side = SHELF.bleed.side * SHELF_SLOT;
  const foot = SHELF.bleed.bottom * SHELF_SLOT;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const alpha = (y * width + x) * 4 + 3;
      const kept = ease(Math.min(x, width - 1 - x), side * 0.8) * ease(height - 1 - y, foot * 0.8);
      // The book itself is solid and is never thinned.
      if ((data[alpha] ?? 0) < 250) data[alpha] = Math.round((data[alpha] ?? 0) * kept);
    }
  return sharp(data, { raw: { width, height, channels: 4 } });
}

async function keep(output: string, name: string, extension: string, bytes: Buffer) {
  const filename = `${name}.${fingerprint(bytes)}.${extension}`;
  await writeFile(path.join(output, filename), bytes);
  return `/bookshelf/atlas/${filename}`;
}

async function encode(output: string, book: AtlasBook, lying: string, standing: string): Promise<BakedBook> {
  const [src, print] = await Promise.all([
    sharp(pixels(lying)).webp({ quality: 82, alphaQuality: 90, effort: 6 }).toBuffer(),
    feather(pixels(standing)).then((image) =>
      image.avif({ quality: 52, effort: 6, chromaSubsampling: "4:2:0" }).toBuffer(),
    ),
  ]);
  return {
    id: book.id,
    src: await keep(output, book.id, "webp", src),
    standing: await keep(output, `${book.id}-standing`, "avif", print),
    width: 640,
    height: 640,
  };
}

/** Draws each book in the page, one at a time, and compresses a few at a time behind the drawing. */
export async function bakeBooks(page: Page, books: AtlasBook[], output: string): Promise<BakedBook[]> {
  const encoding: Promise<BakedBook>[] = [];
  for (const [index, book] of books.entries()) {
    const [lying, standing] = await page.evaluate(
      async (entry) => [await window.renderAtlasPreview(entry), await window.renderShelfPrint(entry)] as const,
      book,
    );
    encoding.push(encode(output, book, lying, standing));
    await encoding[index - ENCODING_AHEAD];
    if (index % 12 === 0 || index === books.length - 1) {
      console.log(`Rendered ${index + 1}/${books.length}: ${book.title}`);
    }
  }
  return Promise.all(encoding);
}

/** Lays every cover, and every drawn book, out on one sheet each. */
export async function bakeSheets(books: AtlasBook[], baked: BakedBook[], output: string): Promise<BakedSheets> {
  const { columns, coverWidth, coverHeight, previewSize } = ATLAS_SHEET;
  const rows = Math.ceil(books.length / columns);
  const coverParts: OverlayOptions[] = [];
  const previewParts: OverlayOptions[] = [];
  for (const [index, book] of books.entries()) {
    const region = atlasCoverRegion(book, books.length);
    const cover = await sharp(path.join(paths.public, book.cover.src)).resize(region.width, region.height).toBuffer();
    coverParts.push({ input: cover, left: region.x, top: region.y });
    const preview = baked[index];
    if (!preview) throw new Error(`${book.title} was not drawn`);
    const print = await sharp(path.join(paths.public, preview.src)).resize(previewSize).toBuffer();
    previewParts.push({
      input: print,
      left: (index % columns) * previewSize,
      top: Math.floor(index / columns) * previewSize,
    });
  }
  const sheet = async (name: string, width: number, height: number, parts: OverlayOptions[], quality: number) => {
    const bytes = await sharp({ create: { width, height, channels: 4, background: "#00000000" } })
      .composite(parts)
      .webp({ quality, alphaQuality: 88, effort: 6 })
      .toBuffer();
    console.log(`${name}: ${(bytes.length / 1024).toFixed(1)} KiB`);
    return keep(output, name, "webp", bytes);
  };
  return {
    // Part of the shelf's first download, which the browser tests hold to 1.5 MB.
    covers: await sheet("covers", columns * coverWidth, rows * coverHeight, coverParts, 71),
    // Shown small and only until the live table takes over, so size matters more here.
    previews: await sheet("previews", columns * previewSize, rows * previewSize, previewParts, 54),
    count: books.length,
  };
}
