import { readFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import type { BookDetails } from "@bradenm/bookshelf/book-details";

import { readEnvironment } from "../command-line/environment";
import { isMissing, readJson, replaceFile, toJson } from "../command-line/files";
import { paths } from "../command-line/paths";
import {
  authorMatches,
  catalogueCategories,
  chooseWork,
  makeDetails,
  mergeDetails,
  metadataKey,
  readEdition,
  readSearch,
  readWork,
  type CatalogueBook,
  type CoverMatch,
  type EditionRecord,
  type MetadataEntry,
} from "./catalogue-records";

const CACHE = path.join(paths.catalogue, "bookshelf-metadata-cache.json");
const OUTPUT = path.join(paths.catalogue, "bookshelf-metadata.json");
const REPORT = path.join(paths.catalogue, "bookshelf-metadata-report.json");

const text = z.string().optional();
const bookSchema = z.object({ title: z.string(), author: z.string() });
const detailsSchema: z.ZodType<BookDetails> = z.object({
  title: z.string(),
  author: z.string(),
  description: text,
  excerptSource: text,
  firstPublished: text,
  publisher: text,
  released: text,
  pages: text,
  categories: z.array(z.string()).optional(),
  sources: z.array(z.string()),
});
const cacheSchema: z.ZodType<{ version: 1; entries: MetadataEntry[] }> = z.object({
  version: z.literal(1),
  entries: z.array(
    z.object({
      title: z.string(),
      author: z.string(),
      checkedAt: z.string(),
      status: z.enum(["matched", "unmatched", "error"]),
      reason: text,
      work: text,
      edition: text,
      details: detailsSchema.optional(),
      subjects: z.array(z.string()).optional(),
    }),
  ),
});
const coversSchema = z.object({
  covers: z.record(
    z.string(),
    bookSchema.extend({
      sourceUrl: z.string().exactOptional(),
      matchedTitle: z.string().exactOptional(),
      matchedAuthor: z.string().exactOptional(),
    }),
  ),
});
const reviewedSchema = z.array(bookSchema.extend({ categories: z.array(z.string()) }));

export interface MetadataOptions {
  /** Rebuild from saved records alone. */
  offline: boolean;
  /** Change nothing, and fail when the published files are not what the saved records make. */
  check: boolean;
  /** Look every title up again. */
  refresh: boolean;
  /** Look up the titles that failed or found no match. */
  retry: boolean;
  /** Stop looking titles up after a short time, so that a build is never held up. */
  quick: boolean;
}

/** One polite queue for Open Library, which gives up when the budget is spent or it keeps failing. */
class CatalogueClient {
  requests = 0;
  readonly #quick: boolean;
  readonly #deadline: number;
  #failures = 0;
  #nextRequest = 0;

  constructor(quick: boolean) {
    this.#quick = quick;
    this.#deadline = Date.now() + (quick ? 45_000 : Infinity);
  }

  get spent(): boolean {
    return this.#failures >= 3 || Date.now() >= this.#deadline || (this.#quick && this.requests >= 24);
  }

  async get(url: string): Promise<string> {
    if (this.spent) throw new Error("Lookup budget reached; saved metadata retained");
    const start = Math.max(Date.now(), this.#nextRequest);
    this.#nextRequest = start + 400;
    await Bun.sleep(Math.max(0, start - Date.now()));
    this.requests++;
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: {
          "User-Agent": "BradenBookshelf/1.0 (https://bradenm.co.uk; braden1996@hotmail.co.uk)",
          Accept: "application/json",
        },
      });
      if (!response.ok) throw new Error(`Catalogue HTTP ${response.status}`);
      this.#failures = 0;
      return await response.text();
    } catch (error) {
      this.#failures++;
      throw error;
    }
  }
}

/** The edition whose cover is on the shelf, when that cover came from Open Library. */
async function findEdition(client: CatalogueClient, book: CatalogueBook, cover: CoverMatch | undefined) {
  const coverId = cover?.sourceUrl?.match(/^https:\/\/covers\.openlibrary\.org\/b\/id\/(\d+)/)?.[1];
  if (!coverId || !cover?.matchedAuthor || !authorMatches(book.author, [cover.matchedAuthor])) return undefined;
  const image = z
    .object({ olid: z.string().nullish() })
    .parse(JSON.parse(await client.get(`https://covers.openlibrary.org/b/id/${coverId}.json`)));
  if (!image.olid || !/^OL\d+M$/.test(image.olid)) return undefined;
  return readEdition(await client.get(`https://openlibrary.org/books/${image.olid}.json`), book, cover);
}

async function lookup(
  client: CatalogueClient,
  book: CatalogueBook,
  cover: CoverMatch | undefined,
): Promise<MetadataEntry> {
  const checked = { ...book, checkedAt: new Date().toISOString() };
  const search = new URL("https://openlibrary.org/search.json");
  search.searchParams.set("title", book.title.split(":")[0] ?? book.title);
  search.searchParams.set(
    "author",
    (book.author.split(/[&;]/)[0] ?? book.author).replace(/\([^)]*\)|\b(?:Dr|M\.?D\.?)\b/gi, ""),
  );
  search.searchParams.set("limit", "6");
  search.searchParams.set("fields", "key,title,author_name,first_publish_year,subject,cover_i,edition_count");
  let match = chooseWork(book, readSearch(await client.get(search.href)), cover);
  if (!match && cover?.matchedTitle && cover.matchedTitle !== book.title) {
    search.searchParams.set("title", cover.matchedTitle);
    match = chooseWork(book, readSearch(await client.get(search.href)), cover);
  }
  const edition: EditionRecord | undefined = await findEdition(client, book, cover);
  const workKey = edition?.works?.[0]?.key ?? match?.key;
  if (!workKey || !/^\/works\/OL\d+W$/.test(workKey)) {
    return { ...checked, status: "unmatched", reason: "No confident title and author match" };
  }
  const work = readWork(await client.get(`https://openlibrary.org${workKey}.json`));
  return {
    ...checked,
    status: "matched",
    work: work.key,
    edition: edition?.key,
    details: makeDetails(book, work, match, edition),
    subjects: work.subjects ?? match?.subject ?? edition?.subjects ?? [],
  };
}

async function readCache(): Promise<MetadataEntry[]> {
  try {
    return (await readJson(CACHE, cacheSchema)).entries;
  } catch (error) {
    // Missing caches are expected on first use; malformed committed data is an error.
    if (isMissing(error)) return [];
    throw error;
  }
}

/** Looks the pending titles up, and saves the cache after each so that a stopped run loses nothing. */
async function lookUpAll(
  client: CatalogueClient,
  pending: CatalogueBook[],
  byBook: Map<string, MetadataEntry>,
  covers: Map<string, CoverMatch>,
) {
  // Two workers share one rate gate. Cache writes are serial and atomic.
  let checkpoint = Promise.resolve();
  const queue = [...pending];
  const work = async () => {
    while (!client.spent) {
      const book = queue.shift();
      if (!book) return;
      const key = metadataKey(book);
      const previous = byBook.get(key);
      let result: MetadataEntry;
      try {
        result = await lookup(client, book, covers.get(key));
        // Never erase a successful record because a catalogue stopped finding it.
        if (previous?.details && !result.details) result.details = previous.details;
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Lookup failed";
        result = { ...previous, ...book, checkedAt: new Date().toISOString(), status: "error", reason };
      }
      byBook.set(key, result);
      const snapshot = toJson({ version: 1, entries: [...byBook.values()] });
      checkpoint = checkpoint.then(() => replaceFile(CACHE, snapshot));
      console.log(`${pending.length - queue.length}/${pending.length} ${result.status}: ${book.title}`);
    }
  };
  await Promise.all([work(), work()]);
  await checkpoint;
}

const FIELDS = ["description", "categories", "firstPublished", "publisher", "pages"] as const;

function describeCoverage(books: CatalogueBook[], details: BookDetails[], byBook: Map<string, MetadataEntry>) {
  const detailsMap = new Map(details.map((detail) => [metadataKey(detail), detail]));
  return {
    total: books.length,
    matched: details.filter((detail) => detail.sources.length).length,
    coverage: Object.fromEntries(
      FIELDS.map((field) => [field, details.filter((detail) => detail[field]?.length).length]),
    ),
    unresolved: books.flatMap((book) => {
      const key = metadataKey(book);
      const missing = FIELDS.filter((field) => !detailsMap.get(key)?.[field]?.length);
      if (missing.length === 0) return [];
      const { status = "pending", reason = "Not provided by the matched catalogue record" } = byBook.get(key) ?? {};
      return [{ ...book, status, missing, reason }];
    }),
  };
}

export async function syncMetadata(options: MetadataOptions): Promise<void> {
  const catalogue = await readJson(path.join(paths.catalogue, "bookshelf.json"), z.array(bookSchema));
  const { covers } = await readJson(path.join(paths.catalogue, "bookshelf-covers.json"), coversSchema);
  const overrides = await readJson(path.join(paths.catalogue, "bookshelf-details.json"), z.array(detailsSchema));
  const reviewed = await readJson(path.join(paths.catalogue, "bookshelf-categories.json"), reviewedSchema);
  const books = [...new Map(catalogue.map((book) => [metadataKey(book), book] as const)).values()].toSorted((a, b) =>
    metadataKey(a).localeCompare(metadataKey(b), "en"),
  );
  const byBook = new Map((await readCache()).map((entry) => [metadataKey(entry), entry]));
  const client = new CatalogueClient(options.quick);
  const offline = options.offline || options.check || readEnvironment().BOOKSHELF_METADATA_OFFLINE === "1";
  if (!offline) {
    const pending = books.filter((book) => {
      const entry = byBook.get(metadataKey(book));
      return options.refresh || !entry || (options.retry && entry.status !== "matched");
    });
    const coverMap = new Map(Object.values(covers).map((cover) => [metadataKey(cover), cover]));
    await lookUpAll(client, pending, byBook, coverMap);
  }
  // Canonical field order makes a fresh network sync identical to an offline rebuild.
  const { entries } = cacheSchema.parse({
    version: 1,
    entries: books.flatMap((book) => byBook.get(metadataKey(book)) ?? []),
  });
  for (const { details, subjects } of entries) {
    if (!details || !subjects) continue;
    const categories = catalogueCategories(subjects);
    if (categories.length > 0) details.categories = categories;
    else delete details.categories;
  }
  const details = mergeDetails(books, entries, overrides, reviewed);
  const report = describeCoverage(books, details, byBook);
  const outputs = [
    [CACHE, toJson({ version: 1, entries })],
    [OUTPUT, toJson(details)],
    [REPORT, toJson(report)],
  ] as const;
  for (const [file, content] of outputs) {
    if (!options.check) await replaceFile(file, content);
    else if ((await readFile(file, "utf8")) !== content) {
      throw new Error(`Stale ${file}; run bun cli bookshelf metadata --offline`);
    }
  }
  console.log(
    `Metadata: ${report.matched}/${books.length} books; ${report.coverage["description"]} descriptions; ${client.requests} requests. See ${path.relative(paths.root, REPORT)}.`,
  );
}
