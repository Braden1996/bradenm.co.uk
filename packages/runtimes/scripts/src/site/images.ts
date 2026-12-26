import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

import { fingerprint, toJson } from "../command-line/files";
import { paths } from "../command-line/paths";
import { createBezel, createPalette } from "./logo-colours";

const CAREER_EDGE = 384;
const CAREER_VIEWER_EDGE = 2048;
const PROFILE_EDGE = 144;
const IMAGE_EXTENSIONS = new Set([".avif", ".jpg", ".jpeg", ".png", ".webp"]);
// These marks also appear in biography detail cards. Keep the social-only
// assets out of the career manifest, while letting the content entries use the
// same stable `/career/*` keys as the original timeline images.
const CAREER_BRANDS = new Set(["cleo.png", "contentsquare.png", "isembard.png", "minecraft.png"]);

async function shrink(source: string, edge: number) {
  const { data, info } = await sharp(source)
    .rotate()
    .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82, alphaQuality: 100, effort: 6, smartSubsample: true })
    .toBuffer({ resolveWithObject: true });
  if (!info.width || !info.height) throw new Error(`Missing dimensions for image: ${source}`);
  return { data, width: info.width, height: info.height };
}

async function listImages(directory: string, wanted: (name: string) => boolean) {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .flatMap((entry) => (entry.isFile() ? [entry.name] : []))
    .filter((name) => IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase()) && wanted(name))
    .toSorted((left, right) => left.localeCompare(right))
    .map((name) => ({ name, source: path.join(directory, name) }));
}

async function describeCareerImage(name: string, source: string, output: string) {
  const image = await shrink(source, CAREER_EDGE);
  const base = path.parse(name).name;
  const filename = `${base}.${fingerprint(image.data)}.webp`;
  await writeFile(path.join(output, filename), image.data);
  // Sampled from the source rather than the resized copy: the bezel is read
  // with the same square `cover` crop the browser applies, so a sector lines
  // up with the arc of rim drawn over it whatever the source aspect was.
  const bezel = await createBezel(source);
  const palette = await createPalette(source);
  const entry = {
    ...(bezel && { bezel }),
    height: image.height,
    ...(palette && { palette }),
    src: `/career/generated/${filename}`,
    width: image.width,
  };
  if (!name.includes("-explainer.")) return entry;
  const viewer = await shrink(source, CAREER_VIEWER_EDGE);
  const viewerFilename = `${base}.viewer.${fingerprint(viewer.data)}.webp`;
  await writeFile(path.join(output, viewerFilename), viewer.data);
  return {
    ...entry,
    viewerHeight: viewer.height,
    viewerSrc: `/career/generated/${viewerFilename}`,
    viewerWidth: viewer.width,
  };
}

async function syncCareerImages() {
  const output = path.join(paths.public, "career", "generated");
  const sources = [
    ...(await listImages(path.join(paths.siteImages, "career"), () => true)),
    ...(await listImages(path.join(paths.siteImages, "brands"), (name) => CAREER_BRANDS.has(name))),
  ];
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  const images = Object.fromEntries(
    await Promise.all(
      sources.map(
        // Career content keeps its existing source path as a stable manifest lookup key.
        async ({ name, source }) => [`/career/${name}`, await describeCareerImage(name, source, output)] as const,
      ),
    ),
  );
  await writeFile(path.join(paths.siteData, "career-images.json"), toJson({ images }));
  return sources.length;
}

async function syncProfileImage() {
  const src = "/braden.webp";
  const { data, width, height } = await shrink(path.join(paths.images, "braden.jpg"), PROFILE_EDGE);
  await writeFile(path.join(paths.public, src), data);
  await writeFile(path.join(paths.siteData, "profile-image.json"), toJson({ src, width, height }));
}

export async function syncSiteImages(): Promise<void> {
  const [careerImages] = await Promise.all([syncCareerImages(), syncProfileImage()]);
  console.log(`Prepared ${careerImages} career images and the profile picture.`);
}
