import sharp from "sharp";

import { generatedAsset } from "@bradenm/paper-images/generated-asset";
import { createPaperWashImage } from "@bradenm/paper-images/gradient";
import { type GlassRimSpec, renderGlassRim } from "@bradenm/paper/glass-rim";

/** The brushed edge of the site's glass bars. */
async function glassRim(name: string, spec: GlassRimSpec) {
  const { width, height, pixels } = renderGlassRim(spec);
  const image = sharp(Buffer.from(pixels), { raw: { channels: 4, height, width } });
  return generatedAsset(name, await image.webp({ alphaQuality: 40, effort: 6, quality: 40 }).toBuffer(), "image/webp");
}

function paperWashBytes() {
  const wash = createPaperWashImage({ opacity: 0.65 });
  return Buffer.from(wash.slice(wash.indexOf(",") + 1), "base64");
}

/** The one colour that the wash's last row averages out to, and how much of the paper it covers. */
export async function getPaperWashEdge() {
  const { data, info } = await sharp(paperWashBytes()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let red = 0;
  let green = 0;
  let blue = 0;
  let alpha = 0;
  for (let offset = data.length - info.width * 4; offset < data.length; offset += 4) {
    const weight = data[offset + 3] ?? 0;
    red += (data[offset] ?? 0) * weight;
    green += (data[offset + 1] ?? 0) * weight;
    blue += (data[offset + 2] ?? 0) * weight;
    alpha += weight;
  }
  const channels = [red, green, blue].map((sum) => Math.round(sum / alpha));
  return { color: `rgb(${channels.join(" ")})`, coverage: Math.round((alpha / info.width / 255) * 100) };
}

async function buildAssets() {
  return {
    glassBar: await glassRim("glass-bar.webp", { height: 52, radius: 26, scale: 2.5, seed: 77, width: 374 }),
    wash: generatedAsset(
      "paper-wash.webp",
      await sharp(paperWashBytes()).webp({ lossless: true }).toBuffer(),
      "image/webp",
    ),
  };
}

let pending: ReturnType<typeof buildAssets> | undefined;

export function getPaperAssets() {
  pending ??= buildAssets();
  return pending;
}
