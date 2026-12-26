import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { paths } from "../../command-line/paths";

const { atlas, bookshelf, catalogue } = paths;

/** Everything a drawn book depends on. The previews are stale when any of it changes. */
const SOURCES = [
  path.join(catalogue, "bookshelf.json"),
  path.join(catalogue, "bookshelf-covers.json"),
  path.join(bookshelf, "atlas-layout.ts"),
  path.join(atlas, "atlas-binding.ts"),
  path.join(atlas, "atlas-scene.ts"),
  path.join(atlas, "atlas-lighting.ts"),
  path.join(atlas, "atlas-hand.ts"),
  path.join(atlas, "atlas-lettering.ts"),
  path.join(atlas, "atlas-studio.ts"),
  path.join(atlas, "atlas-preview.effect.ts"),
  path.join(bookshelf, "atlas-sheet.ts"),
  path.join(bookshelf, "atlas-shelf.ts"),
  path.join(import.meta.dirname, "bake.ts"),
];

export async function atlasFingerprint(): Promise<string> {
  const hash = createHash("sha256");
  for (const content of await Promise.all(SOURCES.map((file) => readFile(file)))) hash.update(content);
  return hash.digest("hex");
}
