import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, access, readdir, unlink } from "node:fs/promises";
import path from "node:path";

import { chromium } from "@playwright/test";
import sharp, { type OverlayOptions } from "sharp";
import { array, number, object, parse, string } from "valibot";

import { ATLAS_SHEET, atlasCoverRegion } from "@bradenm/bookshelf/atlas-sheet";
import { SHELF, SHELF_SLOT } from "@bradenm/bookshelf/atlas-shelf";
import { loadBookshelfSource } from "@bradenm/bookshelf/bookshelf-source";

import { atlasFingerprint } from "./lib/atlas-fingerprint";

interface PreviewManifest {
  version: number;
  fingerprint: string;
  sheets?: { covers: string; previews: string; count: number };
  /** `standing` is the book as it stands on a phone's shelf. */
  books: { id: string; src: string; standing: string; width: number; height: number }[];
}

function ease(distance: number, over: number) {
  const at = Math.min(1, Math.max(0, distance / over));
  return at * at * (3 - 2 * at);
}

function pixels(data: string) {
  return Buffer.from(data.split(",")[1] ?? "", "base64");
}

/** The shadow runs on further than the picture does, so it is let fade out at the picture's edges. */
async function feather(png: Buffer) {
  const { width, height } = SHELF.pixels;
  const { data } = await sharp(png)
    .resize(width, height, { kernel: "lanczos3" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const side = SHELF.bleed.side * SHELF_SLOT;
  const foot = SHELF.bleed.bottom * SHELF_SLOT;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const alpha = (y * width + x) * 4 + 3;
      const kept = ease(Math.min(x, width - 1 - x), side * 0.8) * ease(height - 1 - y, foot * 0.8);
      // The book itself is solid and is never thinned.
      if ((data[alpha] ?? 0) < 250) data[alpha] = Math.round((data[alpha] ?? 0) * kept);
    }
  return sharp(data, { raw: { width, height, channels: 4 } });
}

const fingerprint = await atlasFingerprint();
const manifestPath = "../../libraries/pure/bookshelf/src/data/bookshelf-atlas.json";
const books = loadBookshelfSource().payload.atlas;

if (process.argv.includes("--check")) {
  const manifest = parse(
    object({
      version: number(),
      fingerprint: string(),
      sheets: object({ covers: string(), previews: string(), count: number() }),
      books: array(object({ id: string(), src: string(), standing: string(), width: number(), height: number() })),
    }),
    JSON.parse(await readFile(manifestPath, "utf8")),
  );
  if (
    manifest.fingerprint !== fingerprint ||
    manifest.books.length !== books.length ||
    manifest.books.some((book, index) => book.id !== books[index]?.id)
  ) {
    throw new Error("Atlas previews are stale. Run bun run bookshelf:atlas-assets.");
  }
  await Promise.all(
    [
      ...manifest.books.flatMap((book) => [book.src, book.standing]),
      manifest.sheets.covers,
      manifest.sheets.previews,
    ].map((src) => access(path.join("public", src))),
  );
  console.log(`Atlas previews match all ${books.length} books.`);
} else {
  const limitArgument = process.argv.indexOf("--limit");
  const limit = limitArgument < 0 ? books.length : Number(process.argv[limitArgument + 1]);
  const partial = limit < books.length;
  const output = partial ? "artifacts/atlas-proof" : "public/bookshelf/atlas";
  await mkdir(output, { recursive: true });
  const bundle = await Bun.build({
    entrypoints: ["../../libraries/dom/book-atlas/src/atlas-preview.effect.ts"],
    target: "browser",
    minify: true,
  });
  if (!bundle.success || !bundle.outputs[0]) throw new Error("Could not bundle atlas preview renderer");
  const script = await bundle.outputs[0].text();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/") {
        return new Response('<!doctype html><html><body><script type="module" src="/bake.js"></script></body></html>', {
          headers: { "Content-Type": "text/html" },
        });
      }
      if (url.pathname === "/bake.js") return new Response(script, { headers: { "Content-Type": "text/javascript" } });
      if (!url.pathname.startsWith("/bookshelf/covers/")) return new Response("Not found", { status: 404 });
      const file = Bun.file(path.join("public", decodeURIComponent(url.pathname)));
      return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
    },
  });
  const browser = await chromium.launch({
    executablePath: process.env["CHROME_PATH"] ?? chromium.executablePath(),
    // A Mac draws a book in a twentieth of the time its software renderer takes.
    args: process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu"] : [],
  });
  const manifest: PreviewManifest = { version: 1, fingerprint, books: [] };
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
    page.on("pageerror", (error) => console.error(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") console.error(message.text());
    });
    await page.goto(`http://127.0.0.1:${server.port}`);
    await page.waitForFunction(() => Boolean(window.renderShelfPrint));
    const keep = async (name: string, extension: string, bytes: Buffer) => {
      const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
      const filename = `${name}.${hash}.${extension}`;
      await writeFile(path.join(output, filename), bytes);
      return `/bookshelf/atlas/${filename}`;
    };
    const encode = async (index: number, book: (typeof books)[number], lying: string, standing: string) => {
      const [src, print] = await Promise.all([
        sharp(pixels(lying)).webp({ quality: 82, alphaQuality: 90, effort: 6 }).toBuffer(),
        feather(pixels(standing)).then((image) =>
          image.avif({ quality: 52, effort: 6, chromaSubsampling: "4:2:0" }).toBuffer(),
        ),
      ]);
      manifest.books[index] = {
        id: book.id,
        src: await keep(book.id, "webp", src),
        standing: await keep(`${book.id}-standing`, "avif", print),
        width: 640,
        height: 640,
      };
    };
    // Books are drawn one at a time, and compressed a few at a time behind the drawing.
    const encoding: Promise<void>[] = [];
    for (const [index, book] of books.slice(0, limit).entries()) {
      const [lying, standing] = await page.evaluate(
        async (entry) => [await window.renderAtlasPreview(entry), await window.renderShelfPrint(entry)] as const,
        book,
      );
      encoding.push(encode(index, book, lying, standing));
      if (index >= 8) await encoding[index - 8];
      if (index % 12 === 0 || index === limit - 1) console.log(`Rendered ${index + 1}/${limit}: ${book.title}`);
    }
    await Promise.all(encoding);
    if (!partial) {
      const rows = Math.ceil(books.length / ATLAS_SHEET.columns);
      const coverParts = [];
      const previewParts = [];
      for (const [index, book] of books.entries()) {
        const region = atlasCoverRegion(book, books.length);
        const cover = await sharp(path.join("public", book.cover.src)).resize(region.width, region.height).toBuffer();
        coverParts.push({ input: cover, left: region.x, top: region.y });
        const preview = manifest.books[index];
        if (!preview) continue;
        const print = await sharp(path.join("public", preview.src)).resize(ATLAS_SHEET.previewSize).toBuffer();
        previewParts.push({
          input: print,
          left: (index % ATLAS_SHEET.columns) * ATLAS_SHEET.previewSize,
          top: Math.floor(index / ATLAS_SHEET.columns) * ATLAS_SHEET.previewSize,
        });
      }
      const sheet = async (name: string, width: number, height: number, parts: OverlayOptions[], quality: number) => {
        const bytes = await sharp({
          create: { width, height, channels: 4, background: "#00000000" },
        })
          .composite(parts)
          .webp({ quality, alphaQuality: 88, effort: 6 })
          .toBuffer();
        const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
        const filename = `${name}.${hash}.webp`;
        await writeFile(path.join(output, filename), bytes);
        console.log(`${name}: ${(bytes.length / 1024).toFixed(1)} KiB`);
        return `/bookshelf/atlas/${filename}`;
      };
      manifest.sheets = {
        covers: await sheet(
          "covers",
          ATLAS_SHEET.columns * ATLAS_SHEET.coverWidth,
          rows * ATLAS_SHEET.coverHeight,
          coverParts,
          // Part of the shelf's first download, which the browser tests hold to 1.5 MB.
          71,
        ),
        previews: await sheet(
          "previews",
          ATLAS_SHEET.columns * ATLAS_SHEET.previewSize,
          rows * ATLAS_SHEET.previewSize,
          previewParts,
          // Shown small and only until the live table takes over, so size matters more here.
          54,
        ),
        count: books.length,
      };
    }
    await writeFile(partial ? `${output}/manifest.json` : manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    if (!partial) {
      const current = new Set(
        [
          ...manifest.books.flatMap((book) => [book.src, book.standing]),
          manifest.sheets?.covers ?? "",
          manifest.sheets?.previews ?? "",
        ].map((src) => path.basename(src)),
      );
      const stale = (await readdir(output)).filter(
        (file) => /^(?:book-[\w-]+|covers|previews)\.[a-f0-9]{12}\.(?:webp|avif)$/.test(file) && !current.has(file),
      );
      await Promise.all(stale.map((file) => unlink(path.join(output, file))));
    }
  } finally {
    await browser.close();
    await server.stop();
  }
}
