import { describe, expect, test } from "bun:test";
import { renderPaintedBlock } from "../src/components/lib/paper-paint";

/*
 * Regression pins for the flat gouache blocks, captured from the painter
 * before its helpers were extracted into paper-brush / paper-pigment. The
 * stats are aggregates (not byte hashes) because CI's maths library differs
 * from the workstation's in the last bits of its sines and exponentials,
 * which would otherwise flake an exact hash; ±0.05% is far tighter than any
 * recipe change and far looser than any such rounding.
 */
const pins = [
  {
    alphaSum: 26_808_233,
    covered: 137_549,
    rgbSum: 66_320_455,
    spec: { alpha: 0.78, color: "#96b6a8", rect: { height: 854, width: 177 }, seed: 11 },
  },
  {
    alphaSum: 21_401_907,
    covered: 112_505,
    rgbSum: 39_110_195,
    spec: { alpha: 0.76, color: "#3d82ad", rect: { height: 430, width: 282 }, seed: 47 },
  },
  {
    alphaSum: 9_419_669,
    covered: 42_036,
    rgbSum: 24_385_650,
    spec: { alpha: 0.9, color: "#eec7a2", rect: { height: 165, width: 291 }, seed: 83 },
  },
];

const tolerance = 0.0005;

function measure(pixels: Uint8ClampedArray) {
  let alphaSum = 0;
  let covered = 0;
  let rgbSum = 0;

  for (let offset = 0; offset < pixels.length; offset += 4) {
    const alpha = pixels[offset + 3] ?? 0;
    alphaSum += alpha;

    if (alpha > 0) {
      covered += 1;
      rgbSum += (pixels[offset] ?? 0) + (pixels[offset + 1] ?? 0) + (pixels[offset + 2] ?? 0);
    }
  }

  return { alphaSum, covered, rgbSum };
}

describe("renderPaintedBlock", () => {
  for (const pin of pins) {
    test(`seed ${pin.spec.seed} keeps its coverage and pigment`, () => {
      const block = renderPaintedBlock(pin.spec);
      const stats = measure(block.pixels);

      expect(block.width).toBe(pin.spec.rect.width);
      expect(block.height).toBe(pin.spec.rect.height);
      expect(block.pixels.length).toBe(pin.spec.rect.width * pin.spec.rect.height * 4);
      expect(Math.abs(stats.alphaSum - pin.alphaSum)).toBeLessThanOrEqual(pin.alphaSum * tolerance);
      expect(Math.abs(stats.covered - pin.covered)).toBeLessThanOrEqual(pin.covered * tolerance);
      expect(Math.abs(stats.rgbSum - pin.rgbSum)).toBeLessThanOrEqual(pin.rgbSum * tolerance);
    });
  }

  test("caches by the whole spec, not the seed alone", () => {
    const first = renderPaintedBlock({
      alpha: 0.5,
      color: "#96b6a8",
      rect: { height: 40, width: 60 },
      seed: 5,
    });
    const second = renderPaintedBlock({
      alpha: 0.5,
      color: "#96b6a8",
      rect: { height: 48, width: 60 },
      seed: 5,
    });

    expect(first.height).toBe(40);
    expect(second.height).toBe(48);
  });
});

/** Variance of luminance over the covered texels: the spread the eye reads as mottle. */
function luminanceVariance(pixels: Uint8ClampedArray) {
  const values: number[] = [];

  for (let offset = 0; offset < pixels.length; offset += 4) {
    if ((pixels[offset + 3] ?? 0) > 128) {
      values.push(
        0.2126 * (pixels[offset] ?? 0) +
          0.7152 * (pixels[offset + 1] ?? 0) +
          0.0722 * (pixels[offset + 2] ?? 0),
      );
    }
  }

  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;

  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
}

describe("renderPaintedBlock in the wet look", () => {
  const flat = { alpha: 0.76, color: "#3d82ad", rect: { height: 200, width: 160 }, seed: 47 };
  const wet = { ...flat, companion: "#7595a3", style: "wet" as const };

  test("is deterministic and distinct from the flat look", () => {
    const first = renderPaintedBlock(wet);
    const again = renderPaintedBlock({ ...wet });

    expect(Buffer.from(again.pixels).equals(Buffer.from(first.pixels))).toBe(true);
    expect(Buffer.from(first.pixels).equals(Buffer.from(renderPaintedBlock(flat).pixels))).toBe(
      false,
    );
  });

  test("varies more in tone than the flat look — the mottle the brief asks for", () => {
    expect(luminanceVariance(renderPaintedBlock(wet).pixels)).toBeGreaterThan(
      luminanceVariance(renderPaintedBlock(flat).pixels) * 1.3,
    );
  });
});
