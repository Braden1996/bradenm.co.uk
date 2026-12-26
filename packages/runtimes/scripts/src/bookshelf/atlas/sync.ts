import { access, mkdir, readdir, unlink } from "node:fs/promises";
import path from "node:path";

import { chromium } from "@playwright/test";
import { z } from "zod";

import { loadBookshelfSource } from "@bradenm/bookshelf/bookshelf-source";

import { browserPath } from "../../command-line/browser";
import { readJson, replaceFile, toJson } from "../../command-line/files";
import { artifacts, paths } from "../../command-line/paths";
import { bakeBooks, bakeSheets, type AtlasBook } from "./bake";
import { atlasFingerprint } from "./fingerprint";

const MANIFEST = path.join(paths.catalogue, "bookshelf-atlas.json");
const PRINTS = path.join(paths.public, "bookshelf", "atlas");
const PRINT_NAME = /^(?:book-[\w-]+|covers|previews)\.[a-f0-9]{12}\.(?:webp|avif)$/;

const manifestSchema = z.object({
  version: z.literal(1),
  fingerprint: z.string(),
  books: z.array(z.object({ id: z.string(), src: z.string(), standing: z.string(), width: z.int(), height: z.int() })),
  sheets: z.object({ covers: z.string(), previews: z.string(), count: z.int() }),
});

function printsOf({ books, sheets }: z.output<typeof manifestSchema>) {
  return [...books.flatMap((book) => [book.src, book.standing]), sheets.covers, sheets.previews];
}

async function checkAtlas(books: AtlasBook[]) {
  const manifest = await readJson(MANIFEST, manifestSchema);
  const sameBooks =
    manifest.books.length === books.length && manifest.books.every((book, index) => book.id === books[index]?.id);
  if (!sameBooks || manifest.fingerprint !== (await atlasFingerprint())) {
    throw new Error("The drawn books are stale. Run `bun cli bookshelf atlas`.");
  }
  await Promise.all(printsOf(manifest).map((src) => access(path.join(paths.public, src))));
  console.log(`Atlas previews match all ${books.length} books.`);
}

/** Serves the drawing code, and the covers it draws with, to the browser that runs it. */
async function serveStudio() {
  const bundle = await Bun.build({
    entrypoints: [path.join(paths.atlas, "atlas-preview.effect.ts")],
    target: "browser",
    minify: true,
  });
  const script = await bundle.outputs[0]?.text();
  if (!script) throw new Error("Could not bundle atlas preview renderer");
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/") {
        return new Response('<!doctype html><html><body><script type="module" src="/bake.js"></script></body></html>', {
          headers: { "Content-Type": "text/html" },
        });
      }
      if (pathname === "/bake.js") return new Response(script, { headers: { "Content-Type": "text/javascript" } });
      if (!pathname.startsWith("/bookshelf/covers/")) return new Response("Not found", { status: 404 });
      const file = Bun.file(path.join(paths.public, decodeURIComponent(pathname)));
      return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
    },
  });
}

async function drawBooks(books: AtlasBook[], output: string) {
  const studio = await serveStudio();
  const browser = await chromium.launch({
    executablePath: browserPath(),
    // A Mac draws a book in a twentieth of the time its software renderer takes.
    args: process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu"] : [],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
    page.on("pageerror", (error) => {
      console.error(error.message);
    });
    page.on("console", (message) => {
      if (message.type() === "error") console.error(message.text());
    });
    await page.goto(studio.url.href);
    await page.waitForFunction(() => Boolean(window.renderShelfPrint));
    return await bakeBooks(page, books, output);
  } finally {
    await browser.close();
    await studio.stop();
  }
}

/**
 * Draws every book for the shelf and the table. `check` only says whether that is due, and `limit`
 * draws the first few to the browser tests' artifacts, to look at before a full run.
 */
export async function syncAtlas({ check, limit }: { check: boolean; limit?: number | undefined }): Promise<void> {
  const books = loadBookshelfSource().payload.atlas;
  if (check) {
    await checkAtlas(books);
    return;
  }
  const fingerprint = await atlasFingerprint();
  if (limit !== undefined) {
    const proof = artifacts(undefined, "atlas-proof");
    await mkdir(proof, { recursive: true });
    const baked = await drawBooks(books.slice(0, limit), proof);
    await replaceFile(path.join(proof, "manifest.json"), toJson({ version: 1, fingerprint, books: baked }));
    console.log(`Drew ${baked.length} books in ${proof}`);
    return;
  }
  await mkdir(PRINTS, { recursive: true });
  const baked = await drawBooks(books, PRINTS);
  const manifest = manifestSchema.parse({
    version: 1,
    fingerprint,
    books: baked,
    sheets: await bakeSheets(books, baked, PRINTS),
  });
  await replaceFile(MANIFEST, toJson(manifest));
  const current = new Set(printsOf(manifest).map((src) => path.basename(src)));
  const stale = (await readdir(PRINTS)).filter((file) => PRINT_NAME.test(file) && !current.has(file));
  await Promise.all(stale.map((file) => unlink(path.join(PRINTS, file))));
}
