import { rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp, { type Sharp } from "sharp";

import { fingerprint } from "../../command-line/files";
import { coverFileBase, type ShelfBook } from "./books";
import { COVERS, describeImage, type Cover, type CoverImage } from "./manifest";
import { hasPageCurl, paintOutPageCurl, type RawImage } from "./page-curl";

/*
 * Keep enough detail for high-density displays and browser zoom, without
 * ever enlarging a small source.
 */
export const COVER_WIDTH = 1536;
const CANDIDATE_WIDTHS = [128, 256, 384, 512, 768];
const WEBP = { effort: 6, quality: 84, smartSubsample: true };

export async function coverExists(filename: string): Promise<boolean> {
  try {
    return (await stat(path.join(COVERS, filename))).isFile();
  } catch {
    return false;
  }
}

async function readRaw(picture: Sharp): Promise<RawImage> {
  const { data, info } = await picture.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

function fromRaw({ data, width, height, channels }: RawImage) {
  if (channels !== 4) throw new Error(`Expected four channels, not ${channels}`);
  return sharp(data, { raw: { width, height, channels } });
}

async function store(name: string, picture: Sharp): Promise<CoverImage> {
  const { data, info } = await picture.webp(WEBP).toBuffer({ resolveWithObject: true });
  const filename = `${name}.${fingerprint(data)}.webp`;
  await writeFile(path.join(COVERS, filename), data);
  return describeImage(filename, info);
}

/**
 * `mayCurl` says the source may carry Google's page curl. It is painted out only
 * where one is actually found, and the asset is clean either way.
 */
export async function writeCover(book: ShelfBook, input: string | Uint8Array, mayCurl: boolean): Promise<CoverImage> {
  let picture = sharp(input)
    .rotate()
    .resize({ width: COVER_WIDTH, height: COVER_WIDTH, fit: "inside", withoutEnlargement: true });
  if (mayCurl) {
    const raw = await readRaw(picture);
    picture = fromRaw(hasPageCurl(raw) ? { ...raw, data: paintOutPageCurl(raw) } : raw);
  }
  return store(coverFileBase(book), picture);
}

/** Derive responsive copies locally, retaining the stored master byte for byte. */
export async function deriveSizes(
  book: ShelfBook,
  master: CoverImage,
  existing: CoverImage[] = [],
): Promise<CoverImage[]> {
  // A copy nearly as large as the master saves nobody a download worth having.
  const widths = CANDIDATE_WIDTHS.filter((width) => width * 1.25 <= master.width);
  const copies = await Promise.all(
    widths.map(async (width) => {
      const kept = existing.find((candidate) => candidate.width === width);
      if (kept && (await coverExists(kept.filename))) return kept;
      const copy = sharp(path.join(COVERS, master.filename)).resize({ width, withoutEnlargement: true });
      return store(`${coverFileBase(book)}.${width}`, copy);
    }),
  );
  return [...copies, { filename: master.filename, src: master.src, width: master.width, height: master.height }];
}

/*
 * A stored cover is kept byte for byte unless it predates the current assets and
 * still carries Google's curl, in which case that is painted out and the asset
 * encoded again.
 */
async function reuseMaster(book: ShelfBook, cover: Cover, current: boolean): Promise<CoverImage> {
  const stored = path.join(COVERS, cover.filename);
  const hash = cover.filename.match(/\.([a-f0-9]{12})\.webp$/)?.[1];
  const curled = !current && cover.edge === "curl" && hasPageCurl(await readRaw(sharp(stored)));
  if (!hash || curled) return writeCover(book, stored, curled);
  const filename = `${coverFileBase(book)}.${hash}.webp`;
  if (filename !== cover.filename) await rename(stored, path.join(COVERS, filename));
  return describeImage(filename, cover);
}

export async function reuseCover(book: ShelfBook, cover: Cover, current: boolean): Promise<Cover> {
  const master = await reuseMaster(book, cover, current);
  const sameBook = cover.title === book.title && cover.author === book.author;
  return {
    ...cover,
    title: book.title,
    author: book.author,
    ...master,
    candidates: await deriveSizes(book, master, current ? cover.candidates : []),
    matchedTitle: sameBook ? cover.matchedTitle : book.title,
    matchedAuthor: sameBook ? cover.matchedAuthor : book.author,
    edge: current ? cover.edge : "clean",
  };
}
