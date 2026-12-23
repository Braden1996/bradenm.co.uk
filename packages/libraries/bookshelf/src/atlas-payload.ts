import { array, literal, number, object, optional, safeParse, string, tuple, union } from "valibot";

import { atlasCoverSource, atlasProfile, type AtlasCover } from "./atlas-layout";
import { buildHaystackValue, type BookshelfPayload } from "./bookshelf-data";

// The rendered cards and browser controllers share the same model. Only its
// transport is compact: deterministic geometry and search text are rebuilt
// with the original functions, while image dimensions and metadata stay exact.
const imageSchema = tuple([string(), number(), number()]);
type PackedImage = [src: string, width: number, height: number];
const payloadSchema = object({
  version: literal(1),
  books: array(
    object({
      id: string(),
      title: string(),
      author: string(),
      formats: array(string()),
      cover: object({
        prefix: string(),
        original: imageSchema,
        candidates: array(union([string(), imageSchema])),
      }),
      details: optional(
        object({
          firstPublished: optional(string()),
          pages: optional(string()),
          categories: optional(array(string())),
        }),
      ),
    }),
  ),
});

/** The widths a cover is asked for at: the shelf, then a book held closer and closer. */
export const ATLAS_COVER_WIDTHS = [256, 512, 768] as const;

/** The covers a browser can ask for. The rest of a book's sizes stay on the server. */
function servedCandidates(cover: AtlasCover) {
  const served = new Set(ATLAS_COVER_WIDTHS.map((width) => atlasCoverSource(cover, width)));
  // A request no candidate can fill already falls back to the original.
  return cover.candidates.filter(({ src }) => src !== cover.src && served.has(src));
}

/** A resized cover named by its width, in the original's proportions, is only its name. */
function unpackSized(name: string, [, width, height]: PackedImage): PackedImage {
  const size = Number.parseInt(name, 10);
  return [`${name}.webp`, size, Math.round((height * size) / width)];
}

function packCover(cover: AtlasCover) {
  const candidates = servedCandidates(cover);
  // A book's responsive candidates share most of their URL. Store that prefix
  // once, without rounding dimensions, changing formats, or assuming a host.
  let prefix = cover.src;
  for (const { src } of candidates) {
    let length = 0;
    while (length < prefix.length && prefix[length] === src[length]) length++;
    prefix = prefix.slice(0, length);
  }
  const original: PackedImage = [cover.src.slice(prefix.length), cover.width, cover.height];
  return {
    prefix,
    original,
    candidates: candidates.map(({ src, width, height }) => {
      const packed: PackedImage = [src.slice(prefix.length), width, height];
      const name = packed[0].replace(/\.webp$/, "");
      return unpackSized(name, original).every((value, index) => value === packed[index]) ? name : packed;
    }),
  };
}

/** Serialize the ordered model produced by buildBookshelfViewModel. */
export function serializeAtlasPayload(payload: BookshelfPayload): string {
  const details = new Map(payload.books.map((book) => [book.id, book.details]));
  return JSON.stringify({
    version: 1,
    books: payload.atlas.map(({ id, title, author, formats, cover }) => ({
      id,
      title,
      author,
      formats,
      cover: packCover(cover),
      details: details.get(id),
    })),
  }).replaceAll("<", "\\u003c");
}

export function parseAtlasPayload(text: string): BookshelfPayload | null {
  try {
    const parsed = safeParse(payloadSchema, JSON.parse(text));
    if (!parsed.success) return null;
    const atlas = parsed.output.books.map((book, atlasIndex) => {
      const image = ([src, width, height]: PackedImage) => ({
        src: book.cover.prefix + src,
        width,
        height,
      });
      const cover = {
        ...image(book.cover.original),
        candidates: book.cover.candidates.map((candidate) =>
          image(typeof candidate === "string" ? unpackSized(candidate, book.cover.original) : candidate),
        ),
      };
      return {
        id: book.id,
        atlasIndex,
        title: book.title,
        author: book.author,
        formats: book.formats,
        cover,
        profile: atlasProfile(book.title, book.author, cover.width, cover.height, book.details?.pages),
      };
    });
    return {
      atlas,
      books: parsed.output.books.map((book) => {
        const record: BookshelfPayload["books"][number] = {
          id: book.id,
          text: buildHaystackValue(book),
        };
        if (book.details) record.details = book.details;
        return record;
      }),
    };
  } catch {
    return null;
  }
}
