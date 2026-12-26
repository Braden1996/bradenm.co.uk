import { generatedAsset } from "@bradenm/paper-images/generated-asset";
import { encodeRgbaWebp } from "@bradenm/paper-images/webp";
import { renderPaintedBlock, type PaintedBlockSpec } from "@bradenm/paper/paint";
import { renderPaintedStroke } from "@bradenm/paper/stroke";
import { frontAboutStrokes, rearAboutBlocks } from "@bradenm/portrait-dots/collage";

function imageAsset(name: string, dataUri: string) {
  return generatedAsset(name, Buffer.from(dataUri.slice(dataUri.indexOf(",") + 1), "base64"), "image/webp");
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
  const [foot400, foot800, foot] = await Promise.all([atWidth(400), atWidth(800), atWidth(stroke.rect.width)]);
  return { foot400, foot800, foot };
}

async function buildAssets() {
  const [green, blue, foot] = await Promise.all([
    paintedBlock("portrait-green.webp", rearAboutBlocks.green),
    paintedBlock("portrait-blue.webp", rearAboutBlocks.blue),
    paintedFootAssets(),
  ]);
  return { green, blue, ...foot };
}

let pending: ReturnType<typeof buildAssets> | undefined;

export function getPortraitGeneratedAssets() {
  pending ??= buildAssets();
  return pending;
}
