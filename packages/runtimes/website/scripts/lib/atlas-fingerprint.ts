import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export async function atlasFingerprint(): Promise<string> {
  const files = [
    "../../libraries/bookshelf/src/data/bookshelf.json",
    "../../libraries/bookshelf/src/data/bookshelf-covers.json",
    "../../libraries/bookshelf/src/atlas-layout.ts",
    "../../libraries/book-atlas/src/atlas-binding.ts",
    "../../libraries/book-atlas/src/atlas-scene.ts",
    "../../libraries/book-atlas/src/atlas-lighting.ts",
    "../../libraries/book-atlas/src/atlas-hand.ts",
    "../../libraries/book-atlas/src/atlas-lettering.ts",
    "../../libraries/book-atlas/src/atlas-studio.ts",
    "../../libraries/book-atlas/src/atlas-preview.effect.ts",
    "../../libraries/bookshelf/src/atlas-sheet.ts",
    "../../libraries/bookshelf/src/atlas-shelf.ts",
    "scripts/sync-bookshelf-atlas.effect.ts",
  ];
  const hash = createHash("sha256");
  for (const content of await Promise.all(files.map((file) => readFile(file)))) hash.update(content);
  return hash.digest("hex");
}
