import { fbm2 } from "./paper-noise";

const bendScale = 1.15;
const bendOctaves = 2;
const bendAmount = 0.22;
const coverageBend = 0.16;
const coverageFloor = 0.04;
const coverageCeiling = 0.64;
const sweepGain = 1.06;
const sweepOffset = -0.04;
const sweepTilt = 0.2;
/*
 * The bends are sampled in the sheet's own normalized space rather than in
 * absolute field units, so they stretch with the window instead of staying
 * pinned to its bottom edge. The spans below are the field extents of a
 * typical desktop sheet, preserving its undulation when the bake is scaled.
 */
const bendSpanX = 1.6;
const bendSpanY = 1;
const bendOffset = 0.8;
const veilOffset = Math.sin(2.1) * 0.7;

function smoothstep(edge0: number, edge1: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));

  return t * t * (3 - 2 * t);
}

/**
 * A broad, soft gradient rather than a simulated wash.
 *
 * Two low-frequency noise fields do all the shaping: one gently bends the
 * diagonal sweep that drives colour, the other bends where the colour fades
 * back into bare paper. Both are deliberately large and shallow, so bands
 * undulate without breaking into the wispy fronts a turbulent field produces.
 * Colour itself comes from a lookup table baked at build time, so the perceptual
 * colour work that keeps the warm end reaching the cool end without passing
 * through grey costs the browser nothing.
 */
export function renderPaperWashPixels(
  width: number,
  height: number,
  ramp: Uint8Array,
): Uint8ClampedArray {
  const lastIndex = Math.max(0, Math.floor(ramp.length / 3) - 1);
  const pixels = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const v = y / (height - 1);
    const row = y * width;
    const py = (v - 1) * bendSpanY * bendScale;
    const veilY = py * 0.7 + veilOffset;
    const bendY = py + bendOffset;

    for (let x = 0; x < width; x += 1) {
      const u = x / (width - 1);
      const px = (u - 0.5) * bendSpanX * bendScale;

      const bend = fbm2(px, bendY, bendOctaves, 11) - 0.5;
      const veilBend = fbm2(px * 0.7 + 4.3, veilY, bendOctaves, 29) - 0.5;

      const sweep = v * sweepGain + sweepOffset + (u - 0.5) * sweepTilt + bend * bendAmount;
      const coverage = smoothstep(coverageFloor, coverageCeiling, v + veilBend * coverageBend);
      // Keep noise out of the build-time lookup; it would add bytes to a
      // deliberately smooth wash that is scaled across the whole sheet.
      const rampIndex = Math.max(
        0,
        Math.min(lastIndex, Math.round(Math.max(0, Math.min(1, sweep)) * lastIndex)),
      );
      const rampOffset = rampIndex * 3;
      const offset = (row + x) * 4;

      pixels[offset] = ramp[rampOffset] ?? 0;
      pixels[offset + 1] = ramp[rampOffset + 1] ?? 0;
      pixels[offset + 2] = ramp[rampOffset + 2] ?? 0;
      pixels[offset + 3] = Math.round(coverage * 255);
    }
  }

  return pixels;
}
