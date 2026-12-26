import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";

import { replaceFile, toJson } from "../../command-line/files";
import { paths } from "../../command-line/paths";
import { isAnonymous, normalizeText, readShelf, type ShelfBook } from "./books";
import { coverExists, deriveSizes, reuseCover } from "./images";
import { COVERS, MANIFEST, manifestSchema, readManifest, type Cover, type Manifest } from "./manifest";
import { CoverSources } from "./sources";

/*
 * Bump to have every stored cover re-examined on the next run (no network
 * needed). v2: Google Books' drawn page-curl is painted out of the assets that
 * carry one, and new fetches ask for curl-free, larger scans. v3 retains source
 * provenance and downloads genuine portrait scans at up to 480px with --force.
 * v4 adds smaller responsive candidates derived locally from the stored master.
 */
const ASSET_VERSION = 5;
const CONCURRENCY = 4;
/** Covers shorter than this look soft in the hand. */
const TARGET_HEIGHT = 1000;

interface CoverOptions {
  force: boolean;
  upgrade: boolean;
  only?: string | undefined;
}

/** The stored cover of a book, or of the same title from before its author was known. */
function findStored(book: ShelfBook, covers: Manifest["covers"]): Cover | undefined {
  const exact = covers[book.key];
  if (exact || isAnonymous(book)) return exact;
  const title = normalizeText(book.title);
  const matches = Object.values(covers).filter((cover) => isAnonymous(cover) && normalizeText(cover.title) === title);
  return matches.length === 1 ? matches[0] : undefined;
}

/** Works through a list a few at a time, and answers in the list's own order. */
async function mapInTurn<Item, Result>(items: Item[], work: (item: Item) => Promise<Result>): Promise<Result[]> {
  const results: Result[] = [];
  const queue = items.entries();
  const worker = async () => {
    for (const [index, item] of queue) results[index] = await work(item);
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

async function syncCover(
  book: ShelfBook,
  manifest: Manifest,
  sources: CoverSources,
  refresh: "force" | "upgrade" | false,
) {
  const found = findStored(book, manifest.covers);
  const stored = found && (await coverExists(found.filename)) ? found : undefined;
  const current = manifest.assetVersion === ASSET_VERSION;
  const keep = (reason?: string) => {
    if (reason) console.log(`${stored ? "Kept " : "Miss "} ${book.title} (${reason})`);
    return stored && reuseCover(book, stored, current);
  };
  if (stored && !refresh) return keep();

  /*
   * A cover already on disk is never given up for a failed fetch: a book that
   * cannot be refetched today (the Google Books API has a shared daily quota)
   * keeps the asset it has, and a download that fails on every URL is a miss for
   * that one book rather than the end of the run.
   */
  const fetched = await sources.find(book, found, refresh === "upgrade" && found !== undefined);
  if (!fetched) return keep("no usable source found");
  const { candidate, image, ...source } = fetched;
  if (stored && image.width < (stored.scan ?? stored).width) {
    return keep("available source is smaller than the stored cover");
  }
  console.log(`Saved ${book.title} <- ${candidate.provider} (${image.width}×${image.height})`);
  return {
    title: book.title,
    author: book.author,
    ...image,
    candidates: await deriveSizes(book, image),
    provider: candidate.provider,
    matchedTitle: candidate.matchedTitle,
    matchedAuthor: candidate.matchedAuthor,
    fetchedAt: new Date().toISOString(),
    ...source,
    edge: "clean",
  } satisfies Cover;
}

function describeQuality(covers: Cover[]) {
  const unresolved = covers.flatMap((cover) => {
    const { width, height } = cover.scan ?? cover;
    if (height >= TARGET_HEIGHT) return [];
    return { title: cover.title, author: cover.author, width, height, sourceUrl: cover.sourceUrl ?? null };
  });
  return { targetHeight: TARGET_HEIGHT, coverCount: covers.length, unresolved };
}

export async function syncCovers({ force, upgrade, only }: CoverOptions): Promise<void> {
  await mkdir(COVERS, { recursive: true });
  const books = readShelf(await readFile(path.join(paths.catalogue, "bookshelf.csv"), "utf8"));
  const manifest = await readManifest();
  // Shared by every book, so that one limit on requests covers the whole run.
  const sources = new CoverSources();
  const wanted = only && normalizeText(only);
  const refresh = upgrade ? "upgrade" : force && "force";
  const refreshing = (book: ShelfBook) => (!wanted || normalizeText(book.title).includes(wanted)) && refresh;
  console.log(`Syncing ${books.length} unique titles${refresh ? " from their sources" : ""}...`);

  const synced = await mapInTurn(books, async (book) => ({
    book,
    cover: await syncCover(book, manifest, sources, refreshing(book)),
  }));
  const covers = synced.flatMap(({ book, cover }) => (cover ? [[book.key, cover] as const] : []));
  const missing = synced.flatMap(({ book, cover }) => (cover ? [] : [book]));

  // Publish the complete manifest before removing assets that it supersedes.
  const next = manifestSchema.parse({
    assetVersion: ASSET_VERSION,
    updatedAt: new Date().toISOString(),
    coverCount: covers.length,
    missingCount: missing.length,
    covers: Object.fromEntries(covers),
    missing,
  });
  await replaceFile(MANIFEST, toJson(next));
  await replaceFile(
    path.join(paths.catalogue, "bookshelf-cover-quality.json"),
    toJson(describeQuality(covers.map(([, cover]) => cover))),
  );
  const used = new Set(
    covers.flatMap(([, cover]) => [
      cover.filename,
      cover.scan?.filename,
      ...cover.candidates.map((copy) => copy.filename),
    ]),
  );
  const files = await readdir(COVERS, { withFileTypes: true });
  const stale = files.filter((entry) => entry.isFile() && !used.has(entry.name));
  await Promise.all(stale.map((entry) => rm(path.join(COVERS, entry.name))));
  console.log(`${covers.length} covers available, ${missing.length} still missing, ${stale.length} old files removed.`);
}
