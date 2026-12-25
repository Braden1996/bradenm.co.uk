import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export async function atlasFingerprint(): Promise<string> {
  const files = [
    "../../libraries/pure/bookshelf/src/data/bookshelf.json",
    "../../libraries/pure/bookshelf/src/data/bookshelf-covers.json",
    "../../libraries/pure/bookshelf/src/atlas-layout.ts",
    "../../libraries/dom/book-atlas/src/atlas-binding.ts",
    "../../libraries/dom/book-atlas/src/atlas-scene.ts",
    "../../libraries/dom/book-atlas/src/atlas-lighting.ts",
    "../../libraries/dom/book-atlas/src/atlas-hand.ts",
    "../../libraries/dom/book-atlas/src/atlas-lettering.ts",
    "../../libraries/dom/book-atlas/src/atlas-studio.ts",
    "../../libraries/dom/book-atlas/src/atlas-preview.effect.ts",
    "../../libraries/pure/bookshelf/src/atlas-sheet.ts",
    "../../libraries/pure/bookshelf/src/atlas-shelf.ts",
    "scripts/sync-bookshelf-atlas.effect.ts",
  ];
  const hash = createHash("sha256");
  for (const content of await Promise.all(files.map((file) => readFile(file)))) hash.update(content);
  return hash.digest("hex");
}
