import sharp from "sharp";

const HUES = 24;
/** What a cover without a colour of its own is written in: the site's blue-black. */
const PLAIN = "oklch(0.43 0.05 245)";

/** An 8-bit sRGB channel as linear light. */
function linear(value: number) {
  const at = value / 255;
  return at <= 0.04045 ? at / 12.92 : ((at + 0.055) / 1.055) ** 2.4;
}

/** One sRGB pixel as OKLCH, with its hue in degrees. */
export function pixelColour(
  red: number,
  green: number,
  blue: number,
): { lightness: number; chroma: number; hue: number } {
  const [r, g, b] = [linear(red), linear(green), linear(blue)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const across = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const along = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  return {
    lightness,
    chroma: Math.hypot(across, along),
    hue: ((Math.atan2(along, across) * 180) / Math.PI + 360) % 360,
  };
}

/**
 * The colour a cover is remembered by, as an ink dark enough to write with. The hue is
 * the cover's own; lightness is fixed and chroma held in, so every ink reads as well.
 */
export function inkFromPixels(pixels: Uint8Array): string {
  const bins = Array.from({ length: HUES }, () => ({ weight: 0, x: 0, y: 0, chroma: 0 }));
  for (let index = 0; index + 2 < pixels.length; index += 3) {
    const { chroma, hue } = pixelColour(pixels[index] ?? 0, pixels[index + 1] ?? 0, pixels[index + 2] ?? 0);
    const bin = bins[Math.floor((hue / 360) * HUES) % HUES];
    if (!bin || chroma < 0.03) continue;
    // A small bright title is remembered over a wide dull ground.
    const weight = chroma ** 1.5;
    bin.weight += weight;
    bin.x += Math.cos((hue * Math.PI) / 180) * weight;
    bin.y += Math.sin((hue * Math.PI) / 180) * weight;
    bin.chroma += chroma * weight;
  }
  const strongest = bins.reduce((best, bin) => (bin.weight > best.weight ? bin : best));
  if (strongest.weight / (pixels.length / 3) < 0.0002) return PLAIN;
  const hue = (Math.atan2(strongest.y, strongest.x) * (180 / Math.PI) + 360) % 360;
  const chroma = Math.min(0.12, Math.max(0.06, strongest.chroma / strongest.weight));
  return `oklch(0.43 ${Number(chroma.toFixed(3))} ${Math.round(hue)})`;
}

/** A cover small enough to take in at a glance, as sRGB triples. */
export function coverPixels(file: string): Promise<Uint8Array> {
  return sharp(file)
    .flatten({ background: "#fff" })
    .toColourspace("srgb")
    .resize(32, 48, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer();
}
