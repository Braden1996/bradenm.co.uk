import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

// The about page's portrait assets, gathered once so every route that renders
// the page — the front page and the /career/<slug> views — loads the same set.
import type { ImageMetadata } from "astro";
import { getImage } from "astro:assets";

import aboutGlyphAtlas from "../../../images/about-motion/packed/glyph-atlas.webp?url";
import aboutPackedStill from "../../../images/about-motion/packed/portrait-packed-still.webp?url";
import aboutPackedVideo from "../../../images/about-motion/packed/portrait-packed.mp4?url";
import aboutPropSupport from "../../../images/about-motion/packed/prop-support.png?url";
import aboutPortraitPoster from "../../../images/about-motion/rendered/poster.png";
import { siteFile } from "../../../site-file";
import { frontAboutStrokes } from "./about-blocks";
import type { AboutPortraitAssets } from "./about-portrait-data";
import { getPortraitGeneratedAssets } from "./portrait-generated-assets";

export const aboutPageDescription = "Notes on making things, reading widely, training, food, and life in London.";

// Astro's dev image endpoint caches stable source URLs for a year. Version all
// poster candidates when the bake changes; production already hashes its assets.
const posterRevision = import.meta.env.DEV
  ? createHash("sha256")
      .update(await readFile(siteFile("src/images/about-motion/rendered/poster.png")))
      .digest("hex")
      .slice(0, 12)
  : undefined;

async function posterAtWidth(width: number, format: "avif" | "webp") {
  const image = await getImage({
    src: aboutPortraitPoster,
    width,
    format,
    // Small prints use a lighter encode at the same resolution. Keep extra
    // precision for the fine ink on dense displays and the native-size source.
    quality: format === "avif" ? (width <= 640 ? 50 : 60) : 90,
  });

  const src = posterRevision ? `${image.src}${image.src.includes("?") ? "&" : "?"}v=${posterRevision}` : image.src;
  return { src, width, height: Number(image.attributes["height"]) };
}

const widths = [320, 480, 640, 800, 960, 1200, 1600, 1800];
const [webpPosters, avifPosters, paint] = await Promise.all([
  Promise.all(widths.map((width) => posterAtWidth(width, "webp"))),
  Promise.all(widths.map((width) => posterAtWidth(width, "avif"))),
  getPortraitGeneratedAssets(),
]);
const posterSrcSet = webpPosters.map((image) => `${image.src} ${image.width}w`).join(", ");
const posterAvifSrcSet = avifPosters.map((image) => `${image.src} ${image.width}w`).join(", ");
// Source-size font units use the initial font size, so the site's 1.2 root
// scale is included here. Narrow screens follow the exact composition width;
// wide screens use a conservative height bound without measuring after paint.
function portraitSizes(scale = 1) {
  const sourceSize = (size: string) => (scale === 1 ? size : `calc(${size} * ${scale})`);
  return [
    `(max-width: 760px) ${sourceSize("calc((100vw - 2.4rem) / 1.075)")}`,
    `(max-width: 999px) ${sourceSize("calc((100vw - 3.6rem) / 1.075)")}`,
    sourceSize("min(calc(min(100vw, 105.6rem) - 3.6rem), max(calc(27rem / 1.075), 80vh))"),
  ].join(", ");
}
const posterSizes = portraitSizes();
// Paint rects use the 1200-wide media band, independent of the poster's resolution.
const footWidth = frontAboutStrokes.foot.rect.width;
const footSizes = portraitSizes(footWidth / 1200);
const footSrcSet = [`${paint.foot400.url} 400w`, `${paint.foot800.url} 800w`, `${paint.foot.url} ${footWidth}w`].join(
  ", ",
);
const optimizedPoster = webpPosters.at(-1);
const optimizedAvif = avifPosters.at(-1);
if (!optimizedPoster || !optimizedAvif) throw new Error("Missing portrait poster candidates");

export const aboutPoster: ImageMetadata = {
  src: optimizedPoster.src,
  width: optimizedPoster.width,
  height: optimizedPoster.height,
  format: "webp" as const,
};

export const aboutPortraitAssets: AboutPortraitAssets = {
  posterSrcSet,
  posterAvifSrcSet,
  posterSizes,
  footSrcSet,
  footSizes,
  paint: { green: paint.green.url, blue: paint.blue.url, foot: paint.foot.url },
  glyphAtlas: aboutGlyphAtlas,
  correspondence: paint.correspondence.url,
  packedStill: aboutPackedStill,
  packedVideo: aboutPackedVideo,
  propSupport: aboutPropSupport,
};

/** Preloads the front page's first paint needs; the slug routes want the same. */
export const aboutPreloads = [
  {
    as: "image",
    type: "image/avif",
    fetchpriority: "high",
    href: optimizedAvif.src,
    imagesrcset: posterAvifSrcSet,
    imagesizes: posterSizes,
  },
  // The rear paint is baked into the poster. Only the foreground wash is a
  // separate first-paint image; the live rear textures load on interaction.
  {
    as: "image",
    href: paint.foot.url,
    imagesrcset: footSrcSet,
    imagesizes: footSizes,
    fetchpriority: "low",
  },
] as const;
