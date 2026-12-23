import type { PaintedBitmap } from "./brush";
import { mixPigments, parseHex } from "./pigment";
import { renderPaintedStroke } from "./stroke";

/*
 * Single touches of a loaded brush, laid out in one row of equal cells. Each
 * is cut from a painted stroke, so it carries the same bristles and pooled
 * pigment as the underlines, into a teardrop: round where the brush lands and
 * a point where it lifts. Every dab points right, along its own travel.
 */

interface PaintedDab {
  /** Landing to lifting, texels. */
  length: number;
  /** Widest part, texels. */
  thickness: number;
  pigments: readonly [string, string];
  seed: number;
}

export interface PaintedDabSheetSpec {
  alpha: number;
  cellHeight: number;
  cellWidth: number;
  dabs: readonly PaintedDab[];
  load: number;
}

// The parent stroke's core, relative to the dab cut from it: wide enough that
// the cut falls inside solid paint, not on the stroke's own ragged edge.
const PARENT_THICKNESS = 1.25;
const PARENT_LENGTH = 6;
const PARENT_HEIGHT = 1.7;
// The stretch of the parent the dab is cut from: past its pooled head and
// short of its dry tail.
const CUT_FROM = 0.2;
const CUT_SPAN = 0.5;
const LIFT_CURVE = 1.7;

/** Half-width of the teardrop at a distance along it. */
function teardrop(along: number, { length, thickness, seed }: PaintedDab) {
  const radius = thickness / 2;
  const half =
    along < radius
      ? Math.sqrt(Math.max(0, radius * radius - (radius - along) ** 2))
      : radius * (1 - ((along - radius) / (length - radius)) ** LIFT_CURVE);
  // A hand never presses evenly.
  const phase = (along / thickness) * 5;
  return half * (1 + 0.1 * Math.sin(phase + seed) + 0.07 * Math.sin(2.2 * phase + 2 * seed));
}

/** Bake a row of dabs, one centred in each cell. */
export function renderPaintedDabs(spec: PaintedDabSheetSpec): PaintedBitmap {
  const { cellHeight, cellWidth, dabs } = spec;
  const width = cellWidth * dabs.length;
  const pixels = new Uint8ClampedArray(width * cellHeight * 4);

  for (const [index, dab] of dabs.entries()) {
    const core = dab.thickness * PARENT_THICKNESS;
    const parent = renderPaintedStroke({
      alpha: spec.alpha,
      height: Math.round(core * PARENT_HEIGHT),
      load: spec.load,
      pigments: dab.pigments,
      scale: core / 9.6,
      seed: dab.seed,
      softness: 0.1,
      thickness: core,
      width: Math.round(core * PARENT_LENGTH),
    });

    for (let y = 0; y < cellHeight; y += 1) {
      const across = y + 0.5 - cellHeight / 2;
      const parentY = Math.min(parent.height - 1, Math.max(0, Math.floor(parent.height / 2 + across)));

      for (let x = 0; x < cellWidth; x += 1) {
        const along = x + 0.5 - (cellWidth - dab.length) / 2;
        if (along < 0 || along > dab.length) continue;
        const coverage = Math.min(1, Math.max(0, teardrop(along, dab) - Math.abs(across) + 0.5));
        const parentX = Math.floor((CUT_FROM + (CUT_SPAN * along) / dab.length) * parent.width);
        const source = (parentY * parent.width + parentX) * 4;
        const target = (y * width + index * cellWidth + x) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          pixels[target + channel] = parent.pixels[source + channel] ?? 0;
        }
        pixels[target + 3] = Math.round((parent.pixels[source + 3] ?? 0) * coverage);
      }
    }
  }

  return { height: cellHeight, pixels, width };
}

/** The colour a share of the way from one pigment to another, as hex. */
export function pigmentBetween(from: string, to: string, share: number) {
  const mixed = mixPigments(parseHex(from), parseHex(to), Math.min(1, Math.max(0, share)));
  return `#${mixed
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
