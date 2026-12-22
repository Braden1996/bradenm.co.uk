import { describe, expect, test } from "bun:test";
import { gzipSync } from "node:zlib";
import {
  parseAtlasPayload,
  serializeAtlasPayload,
} from "../src/features/bookshelf/lib/atlas-payload";
import { buildBookshelfViewModel } from "../src/features/bookshelf/lib/bookshelf-data";
import { loadBookshelfSource } from "../src/features/bookshelf/lib/bookshelf-source";

describe("atlas payload transport", () => {
  test("all 165 books retain exact geometry, images, search text and metadata", () => {
    const { payload } = loadBookshelfSource();
    const previous = JSON.stringify(payload);
    const compact = serializeAtlasPayload(payload);
    const restored = parseAtlasPayload(compact);
    expect(payload.atlas).toHaveLength(165);
    // Compare the entire previous wire model, not selected fields or rounded
    // geometry: even one changed candidate, category or float is a regression.
    expect(restored).toEqual(JSON.parse(previous));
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
    expect(parseAtlasPayload(compact)).toEqual(JSON.parse(JSON.stringify(payload)));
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
