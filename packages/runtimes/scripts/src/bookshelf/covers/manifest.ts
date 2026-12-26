import path from "node:path";

import { z } from "zod";

import { isMissing, readJson } from "../../command-line/files";
import { paths } from "../../command-line/paths";

export const COVERS = path.join(paths.public, "bookshelf", "covers");
export const MANIFEST = path.join(paths.catalogue, "bookshelf-covers.json");
const PUBLIC_PREFIX = "/bookshelf/covers";

const size = z.int().positive();
const image = { filename: z.string().regex(/^[\w.-]+\.webp$/), src: z.string(), width: size, height: size };
const imageSchema = z.object(image);

const coverSchema = z.object({
  title: z.string(),
  author: z.string(),
  ...image,
  /** The same cover at smaller sizes, and itself. */
  candidates: z.array(imageSchema),
  provider: z.string(),
  matchedTitle: z.string(),
  matchedAuthor: z.string(),
  fetchedAt: z.string(),
  sourceUrl: z.url().optional(),
  sourceWidth: size.optional(),
  sourceHeight: size.optional(),
  /** Whether Google's drawn page curl may still be on it. */
  edge: z.enum(["clean", "curl"]),
  /** The scan an enhanced cover was drawn from. */
  scan: z
    .object({
      filename: z.string(),
      width: size,
      height: size,
      enlargedWith: z.string().nullable(),
      exposure: z.number().min(1),
      trimmed: z.tuple([z.int(), z.int(), z.int(), z.int()]).optional(),
    })
    .optional(),
});

export const manifestSchema = z.object({
  assetVersion: z.int(),
  updatedAt: z.string().nullable(),
  coverCount: z.int(),
  missingCount: z.int(),
  covers: z.record(z.string(), coverSchema),
  missing: z.array(z.object({ key: z.string(), title: z.string(), author: z.string() })),
});

export type CoverImage = z.output<typeof imageSchema>;
export type Cover = z.output<typeof coverSchema>;
export type Manifest = z.output<typeof manifestSchema>;

export async function readManifest(): Promise<Manifest> {
  try {
    return await readJson(MANIFEST, manifestSchema);
  } catch (error) {
    // There is no manifest before the first sync. A damaged one is an error, or every cover would be fetched again.
    if (!isMissing(error)) throw error;
    return { assetVersion: 0, updatedAt: null, coverCount: 0, missingCount: 0, covers: {}, missing: [] };
  }
}

export function describeImage(filename: string, info: { width: number; height: number }): CoverImage {
  return { filename, src: `${PUBLIC_PREFIX}/${filename}`, width: info.width, height: info.height };
}
