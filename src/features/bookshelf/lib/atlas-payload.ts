import { array, literal, number, object, optional, safeParse, string, tuple } from "valibot";
import { atlasProfile, type AtlasCover } from "./atlas-layout";
import { buildHaystackValue, type BookshelfPayload } from "./bookshelf-data";

// The rendered cards and browser controllers share the same model. Only its
// transport is compact: deterministic geometry and search text are rebuilt
// with the original functions, while image dimensions and metadata stay exact.
const imageSchema = tuple([string(), number(), number()]);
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
        candidates: array(imageSchema),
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

function packCover(cover: AtlasCover) {
  // A book's responsive candidates share most of their URL. Store that prefix
  // once, without rounding dimensions, changing formats, or assuming a host.
  let prefix = cover.src;
  for (const { src } of cover.candidates) {
    let length = 0;
    while (length < prefix.length && prefix[length] === src[length]) length++;
    prefix = prefix.slice(0, length);
  }
  const image = ({
    src,
    width,
    height,
  }: {
    src: string;
    width: number;
    height: number;
  }): [string, number, number] => [src.slice(prefix.length), width, height];
  return { prefix, original: image(cover), candidates: cover.candidates.map(image) };
}

/** Serialize the ordered model produced by buildBookshelfViewModel. */
export function serializeAtlasPayload(payload: BookshelfPayload) {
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
      const image = ([src, width, height]: [string, number, number]) => ({
        src: book.cover.prefix + src,
        width,
        height,
      });
      const cover = {
        ...image(book.cover.original),
        candidates: book.cover.candidates.map(image),
      };
      return {
        id: book.id,
        atlasIndex,
        title: book.title,
        author: book.author,
        formats: book.formats,
        cover,
        profile: atlasProfile(book.title, book.author, cover.width, cover.height),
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
