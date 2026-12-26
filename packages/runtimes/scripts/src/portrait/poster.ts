import { mkdir } from "node:fs/promises";
import path from "node:path";

import { chromium } from "@playwright/test";
import sharp from "sharp";

import { encodeRgbaWebp } from "@bradenm/paper-images/webp";
import { renderPaintedBlock } from "@bradenm/paper/paint";
import type { PosterRequest } from "@bradenm/portrait-canvas/types/poster";
import { MEDIA_TO_STAGE_X, onStage, rearAboutBlocks, type AboutBlock } from "@bradenm/portrait-dots/collage";
import { HEIGHT, WIDTH } from "@bradenm/portrait-dots/frame";
import { gelatoStory } from "@bradenm/portrait-dots/gelato-story";

import { browserPath } from "../command-line/browser";
import { replaceFile } from "../command-line/files";
import { paths } from "../command-line/paths";

/** Pixels to one of the frame's. The site makes every smaller size from this one. */
const SCALE = 1.5;

async function serveStudio(pictures: string) {
  const bundle = await Bun.build({
    entrypoints: [path.join(paths.portraitCanvas, "poster.effect.ts")],
    target: "browser",
    minify: true,
  });
  const script = await bundle.outputs[0]?.text();
  if (!script) throw new Error("The portrait's drawing code could not be bundled");
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/") {
        return new Response('<!doctype html><script type="module" src="/poster.js"></script>', {
          headers: { "Content-Type": "text/html" },
        });
      }
      if (pathname === "/poster.js") return new Response(script, { headers: { "Content-Type": "text/javascript" } });
      const file = Bun.file(path.join(pictures, path.basename(pathname)));
      return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
    },
  });
}

async function paint(block: AboutBlock) {
  const url = await encodeRgbaWebp(renderPaintedBlock(block), {
    alphaQuality: 100,
    downsample: 1,
    key: JSON.stringify(block),
    quality: 82,
  });
  return { url, rect: onStage(block) };
}

/** Draws the still in a browser, with the code that draws the live portrait, and keeps the part the photo fills. */
export async function drawPoster(options: {
  pictures?: string | undefined;
  output?: string | undefined;
}): Promise<void> {
  const pictures = options.pictures ? path.resolve(options.pictures) : paths.portrait;
  const output = options.output ? path.resolve(options.output) : paths.portrait;
  const hasStory = await Bun.file(path.join(pictures, "ending.avif")).exists();
  const story = { plan: gelatoStory, mouth: "/mouth.avif", arm: "/arm.avif", cup: "/cup.avif", ending: "/ending.avif" };
  const [green, blue] = await Promise.all([paint(rearAboutBlocks.green), paint(rearAboutBlocks.blue)]);
  const request: PosterRequest = {
    files: { sheet: "/figure.bin", body: "/body.avif", story: hasStory ? story : undefined },
    green,
    blue,
    scale: SCALE,
  };

  const studio = await serveStudio(pictures);
  const browser = await chromium.launch({ executablePath: browserPath() });
  try {
    const page = await browser.newPage();
    page.on("pageerror", (error) => {
      console.error(error.message);
    });
    await page.goto(studio.url.href);
    await page.waitForFunction(() => "drawPortraitPoster" in window);
    const drawn = await page.evaluate((asked) => window.drawPortraitPoster(asked), request);
    const poster = await sharp(Buffer.from(drawn.slice(drawn.indexOf(",") + 1), "base64"))
      .extract({ left: MEDIA_TO_STAGE_X * SCALE, top: 0, width: WIDTH * SCALE, height: HEIGHT * SCALE })
      .png()
      .toBuffer();
    await mkdir(output, { recursive: true });
    await replaceFile(path.join(output, "poster.png"), poster);
    console.log(`Drew ${path.join(output, "poster.png")}`);
  } finally {
    await browser.close();
    await studio.stop();
  }
}
