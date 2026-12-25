import sharp from "sharp";

import { generatedAsset } from "@bradenm/paper-images/generated-asset";
import { createPaperWashImage } from "@bradenm/paper-images/gradient";
import { type GlassRimSpec, renderGlassRim } from "@bradenm/paper/glass-rim";

/** The brushed edge of the site's glass, for a bar and for the pane that opens out of it. */
async function glassRim(name: string, spec: GlassRimSpec) {
  const { width, height, pixels } = renderGlassRim(spec);
  const image = sharp(Buffer.from(pixels), { raw: { channels: 4, height, width } });
  return generatedAsset(name, await image.webp({ alphaQuality: 40, effort: 6, quality: 40 }).toBuffer(), "image/webp");
}

async function buildAssets() {
  const wash = createPaperWashImage({ opacity: 0.65 });
  const washBytes = Buffer.from(wash.slice(wash.indexOf(",") + 1), "base64");
  const [glassBar, glassPane] = await Promise.all([
    glassRim("glass-bar.webp", { height: 52, radius: 26, scale: 2.5, seed: 77, width: 374 }),
    glassRim("glass-pane.webp", { height: 254, radius: 26, scale: 2, seed: 41, width: 288 }),
  ]);
  return {
    glassBar,
    glassPane,
    wash: generatedAsset("paper-wash.webp", await sharp(washBytes).webp({ lossless: true }).toBuffer(), "image/webp"),
  };
}

let pending: ReturnType<typeof buildAssets> | undefined;

export function getPaperAssets() {
  pending ??= buildAssets();
  return pending;
}
