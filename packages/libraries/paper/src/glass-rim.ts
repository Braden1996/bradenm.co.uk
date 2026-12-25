import { paperWashAccents } from "./accents";
import { type PaintedBitmap, smoothstep } from "./brush";
import { periodicFbm2 } from "./noise";
import { mixPigments, parseHex, type Rgb } from "./pigment";
import { rimPerimeter, rimPoint } from "./rim";

/*
 * The painted edge of the site's glass: a loaded brush of honey dragged once
 * around the rim, gone to patina where it was left longest. It is baked at
 * build time, so the glass is itself from the first paint and costs the
 * browser one small image.
 */

export interface GlassRimSpec {
  /** CSS pixels. */
  height: number;
  radius: number;
  /** Texels per CSS pixel. */
  scale: number;
  seed: number;
  width: number;
}

const honey = parseHex("#e3ae45");
const amber = parseHex("#c98a3a");
const patina = parseHex("#5f9c8b");
const verdigris = parseHex(paperWashAccents.green);
const white: Rgb = [1, 1, 1];

/** Straight alpha over straight alpha. */
function over(under: readonly [Rgb, number], colour: Rgb, alpha: number): [Rgb, number] {
  const [base, baseAlpha] = under;
  const total = alpha + baseAlpha * (1 - alpha);
  if (total <= 0) return [colour, 0];
  const channel = (index: 0 | 1 | 2) => (colour[index] * alpha + base[index] * baseAlpha * (1 - alpha)) / total;
  return [[channel(0), channel(1), channel(2)], total];
}

export function renderGlassRim(spec: GlassRimSpec): PaintedBitmap {
  const { width, height, scale, seed } = spec;
  const columns = Math.round(width * scale);
  const rows = Math.round(height * scale);
  const pixels = new Uint8ClampedArray(columns * rows * 4);
  const perimeter = rimPerimeter(spec);
  // Whole cells around the edge, so the end of the stroke meets its beginning.
  const loads = Math.max(3, Math.round(perimeter / 90));
  const hairs = Math.max(6, Math.round(perimeter / 34));

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const x = (column + 0.5) / scale;
      const y = (row + 0.5) / scale;
      const { depth, along, normalX, normalY } = rimPoint(x, y, spec);
      if (depth < -0.5) continue;
      const inside = smoothstep(-0.5, 0.5, depth);

      // How wet the brush was here, how far in it reached, and which hairs were still carrying paint.
      const load = periodicFbm2(along * loads, 0.5, 2, loads, 8, seed);
      const pooled = 0.5 + 0.5 * normalY;
      const reach = 1.6 + 2.2 * smoothstep(0.35, 0.72, load) + 0.8 * pooled;
      const hair = periodicFbm2(along * hairs, depth * 1.5, 3, hairs, 64, seed + 7);
      const body = 1 - smoothstep(reach * 0.25, reach, depth);
      const dry = smoothstep(0.32, 0.62, hair + body * 0.42 - 0.12);
      const paint = body * dry * (0.3 + 0.5 * load + 0.08 * pooled);

      // Patina gathers in patches, more of it on the left and towards the foot.
      const age = periodicFbm2(along * loads, 3.5, 3, loads, 8, seed + 19) + (0.5 - x / width) * 0.22 + pooled * 0.05;
      const aged = smoothstep(0.46, 0.62, age);
      const warm = mixPigments(honey, amber, smoothstep(0.45, 0.8, hair));
      const cool = mixPigments(patina, verdigris, smoothstep(0.35, 0.7, hair));
      let pixel: [Rgb, number] = [mixPigments(warm, cool, aged), Math.min(0.72, paint)];

      // Where the edge turns away it catches the light: above, and its answer below.
      const facing = -(normalX * 0.5 + normalY * 0.866);
      const lit = 0.3 + 0.7 * Math.max(0, facing) ** 1.5 + 0.35 * Math.max(0, -facing) ** 3;
      const line = 1 - smoothstep(0.55, 1.35, Math.abs(depth - 0.7));
      pixel = over(pixel, white, Math.min(1, line * lit));

      const offset = (row * columns + column) * 4;
      pixels[offset] = pixel[0][0] * 255;
      pixels[offset + 1] = pixel[0][1] * 255;
      pixels[offset + 2] = pixel[0][2] * 255;
      pixels[offset + 3] = pixel[1] * inside * 255;
    }
  }

  return { height: rows, pixels, width: columns };
}
