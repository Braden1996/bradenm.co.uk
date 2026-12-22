import { describe, expect, test } from "bun:test";
import { gzipSync } from "node:zlib";

import { atlasCoverSource, type AtlasBook } from "./atlas-layout";
import { ATLAS_COVER_WIDTHS, parseAtlasPayload, serializeAtlasPayload } from "./atlas-payload";
import { buildBookshelfViewModel } from "./bookshelf-data";
import { loadBookshelfSource } from "./bookshelf-source";

/** A book's artwork as a browser sees it: the original, and what each request it can make returns. */
function served({ cover, ...book }: AtlasBook) {
  const { src, width, height } = cover;
  return { ...book, src, width, height, requests: ATLAS_COVER_WIDTHS.map((size) => atlasCoverSource(cover, size)) };
}

describe("atlas payload transport", () => {
  test("every book retains exact geometry, images, search text and metadata", () => {
    const { payload } = loadBookshelfSource();
    const previous = JSON.stringify(payload);
    const compact = serializeAtlasPayload(payload);
    const restored = parseAtlasPayload(compact);
    expect(payload.atlas).toHaveLength(payload.books.length);
    if (!restored) throw new Error("The catalogue did not survive its own transport");
    // Every field and float is exact, and every cover a browser can ask for is the same file.
    const wire: unknown = JSON.parse(JSON.stringify(payload.books));
    expect(wire).toEqual(restored.books);
    expect(restored.atlas.map(served)).toEqual(payload.atlas.map(served));
    // What does travel is exact too: a size worked out from its name must be the size it is.
    for (const [index, { cover }] of restored.atlas.entries()) {
      for (const candidate of cover.candidates) {
        expect(payload.atlas[index]?.cover.candidates).toContainEqual(candidate);
      }
    }
    expect(compact.length).toBeLessThan(previous.length * 0.5);
    expect(gzipSync(compact).byteLength).toBeLessThan(gzipSync(previous).byteLength * 0.75);
    expect(compact).not.toContain('"filename"');
  });

  test("missing covers, unrelated URLs and HTML-like titles survive exactly", () => {
    const { payload } = buildBookshelfViewModel(
      [
        { title: "A </script> title", author: "Zoë & André", medium: "Physical" },
        { title: "No cover", author: "Someone", medium: "Kindle" },
      ],
      {
        "a script title::zoe andre": {
          src: "https://images.example/original.webp",
          width: 413,
          height: 617,
          candidates: [
            { src: "/another/cover.avif", width: 127, height: 190 },
            { src: "https://images.example/original.webp", width: 413, height: 617 },
          ],
        },
      },
    );
    const compact = serializeAtlasPayload(payload);
    expect(compact).not.toContain("</script>");
    const restored = parseAtlasPayload(compact);
    expect(restored?.books).toEqual(payload.books);
    expect(restored?.atlas.map(served)).toEqual(payload.atlas.map(served));
    expect(parseAtlasPayload(serializeAtlasPayload({ atlas: [], books: [] }))).toEqual({
      atlas: [],
      books: [],
    });
  });

  test("malformed versions and image records leave the native shelf available", () => {
    const { payload } = loadBookshelfSource();
    const serialized = serializeAtlasPayload(payload);
    expect(parseAtlasPayload(serialized.replace('"version":1', '"version":2'))).toBeNull();
    expect(parseAtlasPayload(serialized.replace('"original":[', '"original":[null,'))).toBeNull();
    expect(parseAtlasPayload('{"version":1,"books":[{}]}')).toBeNull();
    expect(parseAtlasPayload("not JSON")).toBeNull();
  });
});
