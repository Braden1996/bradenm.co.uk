import sharp from "sharp";
import { z } from "zod";

import { isAnonymous, normalizeText, scoreMatch, searchAttempts, type ShelfBook } from "./books";
import { COVER_WIDTH, writeCover } from "./images";
import type { Cover, CoverImage } from "./manifest";

const REQUEST_TIMEOUT = 15_000;
const GOOD_WIDTH = 300;
const USER_AGENT = "bradenm.co.uk bookshelf cover sync";

const openLibrarySchema = z.object({
  docs: z
    .array(
      z.object({
        title: z.string().default(""),
        author_name: z.array(z.string()).default([]),
        cover_i: z.int().optional(),
      }),
    )
    .default([]),
});

const googleBooksSchema = z.object({
  items: z
    .array(
      z.object({
        volumeInfo: z
          .object({
            title: z.string().default(""),
            authors: z.array(z.string()).default([]),
            imageLinks: z.partialRecord(
              z.enum(["extraLarge", "large", "medium", "small", "thumbnail", "smallThumbnail"]),
              z.string(),
            ),
          })
          .partial({ imageLinks: true })
          .optional(),
      }),
    )
    .default([]),
});

interface Candidate {
  readonly provider: string;
  readonly imageUrl: string;
  readonly edge: Cover["edge"];
  readonly matchedTitle: string;
  readonly matchedAuthor: string;
}

interface Scored extends Candidate {
  readonly score: number;
}

interface FetchedCover {
  readonly candidate: Candidate;
  readonly image: CoverImage;
  readonly sourceUrl: string;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
}

function bestOf(candidates: Scored[]) {
  const [best] = candidates.toSorted((left, right) => right.score - left.score);
  return best && best.score >= 4 ? best : undefined;
}

/** The searches of one sync. A provider that says it is over its quota is left alone for the rest of it. */
export class CoverSources {
  readonly #exhausted = new Set<string>();
  readonly #keepEdition: boolean;
  #nextOpenLibraryRequest = 0;

  /** `keepEdition` only fetches the recorded source again, so that an upgrade never swaps the edition. */
  constructor(keepEdition: boolean) {
    this.#keepEdition = keepEdition;
  }

  async #fetchJson<Schema extends z.ZodType>(url: URL, schema: Schema): Promise<z.output<Schema>> {
    if (this.#exhausted.has(url.hostname)) throw new Error(`${url.hostname} is unavailable for this sync`);
    if (url.hostname === "openlibrary.org") {
      const wait = Math.max(0, this.#nextOpenLibraryRequest - Date.now());
      this.#nextOpenLibraryRequest = Date.now() + wait + 1000;
      await Bun.sleep(wait);
    }
    const response = await fetch(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
    });
    if (response.status === 429) this.#exhausted.add(url.hostname);
    if (!response.ok) throw new Error(`Request failed with ${response.status} for ${url.href}`);
    return schema.parse(await response.json());
  }

  async #searchOpenLibrary(book: ShelfBook): Promise<Candidate | undefined> {
    const wanted = { title: normalizeText(book.title), author: normalizeText(book.author) };
    // Stop once we find a strong match instead of exhaustively querying every variant.
    for (const { title, author } of searchAttempts(book)) {
      const url = new URL("https://openlibrary.org/search.json");
      url.search = new URLSearchParams({
        title,
        limit: "8",
        fields: "title,author_name,cover_i",
        language: "eng",
        ...(author && { author }),
      }).toString();
      const { docs } = await this.#fetchJson(url, openLibrarySchema);
      const match = bestOf(
        docs.flatMap((entry) => {
          const titleScore = scoreMatch(normalizeText(entry.title), wanted.title);
          const authorScore = scoreMatch(normalizeText(entry.author_name.join(" ")), wanted.author);
          if (!entry.cover_i || titleScore < 4 || (!isAnonymous(book) && authorScore < 0.5)) return [];
          return {
            provider: "openlibrary",
            score: titleScore + authorScore,
            imageUrl: `https://covers.openlibrary.org/b/id/${entry.cover_i}.jpg?default=false`,
            edge: "clean",
            matchedTitle: entry.title,
            matchedAuthor: entry.author_name.join(", "),
          };
        }),
      );
      if (match) return match;
    }
    return undefined;
  }

  async #searchGoogleBooks(book: ShelfBook): Promise<Candidate | undefined> {
    const wanted = { title: normalizeText(book.title), author: normalizeText(book.author) };
    for (const { title, author } of searchAttempts(book)) {
      const url = new URL("https://www.googleapis.com/books/v1/volumes");
      const query = author ? `intitle:${title} inauthor:${author}` : `intitle:${title}`;
      url.search = new URLSearchParams({ q: query, maxResults: "8", printType: "books" }).toString();
      const { items } = await this.#fetchJson(url, googleBooksSchema);
      const match = bestOf(
        items.flatMap(({ volumeInfo }) => {
          const links = volumeInfo?.imageLinks;
          const image =
            links?.extraLarge ??
            links?.large ??
            links?.medium ??
            links?.small ??
            links?.thumbnail ??
            links?.smallThumbnail;
          if (!volumeInfo || !image) return [];
          return {
            provider: "google-books",
            score:
              scoreMatch(normalizeText(volumeInfo.title), wanted.title) +
              scoreMatch(normalizeText(volumeInfo.authors.join(" ")), wanted.author),
            imageUrl: image.replace("http://", "https://"),
            // The API hands out `edge=curl` thumbnails; the download asks for better.
            edge: "curl",
            matchedTitle: volumeInfo.title,
            matchedAuthor: volumeInfo.authors.join(", "),
          };
        }),
      );
      if (match) return match;
    }
    return undefined;
  }

  /** The first source with a cover wide enough, or else the widest found. */
  async find(book: ShelfBook, existing: Cover | undefined): Promise<FetchedCover | undefined> {
    const attempts: { host?: string; find: () => Promise<Candidate | undefined> }[] = [];
    if (existing?.sourceUrl) {
      const { provider, sourceUrl, matchedTitle, matchedAuthor } = existing;
      const edge = new URL(sourceUrl).searchParams.get("edge") === "curl" ? "curl" : "clean";
      const recorded = { provider, imageUrl: sourceUrl, edge, matchedTitle, matchedAuthor } as const;
      attempts.push({ find: () => Promise.resolve(recorded) });
    }
    if (!this.#keepEdition) {
      attempts.push(
        { host: "openlibrary.org", find: () => this.#searchOpenLibrary(book) },
        { host: "www.googleapis.com", find: () => this.#searchGoogleBooks(book) },
      );
    }
    let best: FetchedCover | undefined;
    // A fallback provider is only queried when the preferred source is insufficient.
    for (const { host, find } of attempts) {
      if (host && this.#exhausted.has(host)) continue;
      try {
        const candidate = await find();
        if (!candidate) continue;
        const fetched = await download(book, candidate);
        if (!best || fetched.image.width > best.image.width) best = fetched;
        if (fetched.image.width >= GOOD_WIDTH) return best;
      } catch (error) {
        console.warn(`Source failed for "${book.title}": ${String(error)}`);
      }
    }
    return best;
  }
}

/*
 * Try the original Open Library scan before the 500px-tall preview. Google's
 * thumbnail parameters need upgrading even when the URL has no page-curl.
 */
function imageAttempts(candidate: Pick<Candidate, "provider" | "imageUrl" | "edge">): {
  edge: Cover["edge"];
  url: string;
}[] {
  const url = new URL(candidate.imageUrl);
  if (url.hostname === "covers.openlibrary.org") {
    const original = new URL(url);
    original.pathname = original.pathname.replace(/-[SML]\.jpg$/, ".jpg");
    const large = new URL(original);
    large.pathname = large.pathname.replace(/\.jpg$/, "-L.jpg");
    return [
      { edge: "clean", url: original.href },
      { edge: "clean", url: large.href },
    ];
  }
  if (candidate.provider !== "google-books") return [{ edge: "clean", url: candidate.imageUrl }];
  const clean = new URL(url);
  clean.searchParams.delete("edge");
  const large = new URL(clean);
  large.searchParams.set("fife", `w${COVER_WIDTH}`);
  return [
    { edge: "clean", url: large.href },
    { edge: "clean", url: clean.href },
    { edge: candidate.edge, url: candidate.imageUrl },
  ];
}

async function fetchImage(url: string) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    headers: { "user-agent": USER_AGENT, accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8" },
  });
  if (!response.ok) throw new Error(`Image download failed with ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const { autoOrient } = await sharp(bytes).metadata();
  // Reject provider placeholders and avoid stretching audiobook squares into books.
  if (autoOrient.width < 80 || autoOrient.height / autoOrient.width < 1.15) {
    throw new Error("Source is too small or is not a portrait book cover");
  }
  return { bytes, width: autoOrient.width, height: autoOrient.height };
}

async function download(book: ShelfBook, candidate: Candidate): Promise<FetchedCover> {
  let failure: unknown = new Error("Image download failed");
  let best: (Awaited<ReturnType<typeof fetchImage>> & ReturnType<typeof imageAttempts>[number]) | undefined;
  // Each URL is a fallback for the previous one, including low-resolution responses.
  for (const attempt of imageAttempts(candidate)) {
    try {
      const image = await fetchImage(attempt.url);
      if (!best || image.width > best.width) best = { ...image, ...attempt };
      if (image.width >= COVER_WIDTH) break;
    } catch (error) {
      failure = error;
    }
  }
  if (!best) throw failure;
  return {
    candidate,
    image: await writeCover(book, best.bytes, best.edge === "curl"),
    sourceUrl: best.url,
    sourceWidth: best.width,
    sourceHeight: best.height,
  };
}
