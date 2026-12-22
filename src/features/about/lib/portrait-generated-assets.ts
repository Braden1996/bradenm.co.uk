import sharp from "sharp";
import { generatedAsset } from "../../../utils/build/generated-asset";
import { renderPaintedBlock, type PaintedBlockSpec } from "../../../components/lib/paper-paint";
import { renderPaintedStroke } from "../../../components/lib/paper-stroke";
import { encodeRgbaWebp } from "../../../components/lib/paper-webp";
import { frontAboutStrokes, rearAboutBlocks } from "./about-blocks";

function imageAsset(name: string, dataUri: string) {
  return generatedAsset(
    name,
    Buffer.from(dataUri.slice(dataUri.indexOf(",") + 1), "base64"),
    "image/webp",
  );
}

async function paintedBlock(name: string, spec: PaintedBlockSpec) {
  const image = await encodeRgbaWebp(renderPaintedBlock(spec), {
    alphaQuality: 100,
    downsample: 1,
    key: JSON.stringify(spec),
    quality: 82,
  });
  return imageAsset(name, image);
}

async function paintedFootAssets() {
  const stroke = frontAboutStrokes.foot;
  const spec = {
    alpha: stroke.alpha,
    front: stroke.front,
    height: stroke.rect.height,
    load: stroke.load,
    pigments: stroke.pigments,
    scale: 1,
    seed: stroke.seed,
    softness: stroke.softness,
    thickness: stroke.thickness,
    width: stroke.rect.width,
  };
  const bitmap = renderPaintedStroke(spec);
  async function atWidth(width: number) {
    const image = await encodeRgbaWebp(bitmap, {
      alphaQuality: 100,
      downsample: stroke.rect.width / width,
      key: JSON.stringify(spec),
      quality: 82,
    });
    return imageAsset(`portrait-foot${width === stroke.rect.width ? "" : `-${width}`}.webp`, image);
  }
  const [foot400, foot800, foot] = await Promise.all([
    atWidth(400),
    atWidth(800),
    atWidth(stroke.rect.width),
  ]);
  return { foot400, foot800, foot };
}

/**
 * The interpolation bake authors the frame-correspondence atlas as PNG. Its
 * texels are cell IDs read with NEAREST sampling, so only a lossless encode
 * will do: lossless WebP that keeps the RGB under transparent texels ships the
 * identical RGBA about a third smaller.
 */
async function correspondenceAsset() {
  const bytes = await sharp("images/source/about-motion/packed/portrait-correspondence.png")
    .webp({ effort: 6, exact: true, lossless: true })
    .toBuffer();
  return generatedAsset("portrait-correspondence.webp", bytes, "image/webp");
}

async function buildAssets() {
  const [green, blue, foot, correspondence] = await Promise.all([
    paintedBlock("portrait-green.webp", rearAboutBlocks.green),
    paintedBlock("portrait-blue.webp", rearAboutBlocks.blue),
    paintedFootAssets(),
    correspondenceAsset(),
  ]);
  return { green, blue, ...foot, correspondence };
}

let pending: ReturnType<typeof buildAssets> | undefined;

export function getPortraitGeneratedAssets() {
  pending ??= buildAssets();
  return pending;
}
