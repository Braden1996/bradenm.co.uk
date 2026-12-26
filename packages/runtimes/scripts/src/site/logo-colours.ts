import { Helmlab } from "helmlab";
import sharp from "sharp";

interface Pixel {
  red: number;
  green: number;
  blue: number;
  x: number;
  y: number;
}

interface Lch {
  chroma: number;
  hue: number;
  lightness: number;
}

interface Sector {
  chroma: number;
  lightness: number;
  weight: number;
  x: number;
  y: number;
}

/** The colours of the ring drawn round a logo, as CSS hex. */
interface Bezel {
  edge: string;
  fill: string;
  rim: string[];
}

/*
 * Bezel sampling.
 *
 * A logo is shown edge to edge inside a squircle, and the squircle is wrapped
 * by a ring painted with colour lifted out of the logo itself — the frame is
 * made of whatever material the icon is made of, and never paints over it. All
 * of that is measured here, at build time, and baked into the manifest as plain
 * hex, so the colour library never reaches the browser.
 *
 * Colour is read in Helmlab's LCh space rather than sRGB because every decision
 * below is really about lightness or chroma independently of hue, and only a
 * perceptual space lets those be moved without dragging the others along.
 */
const bezelSectorCount = 12;
const bezelSampleSize = 48;
/**
 * The sample annulus starts well inside the border. Most company icons are a
 * flat plate with the mark floating in the middle, so an annulus hugging the
 * outer pixels reads back one uniform colour and the ring has nothing to say.
 * Biting this far in lets an off-centre mark push its hue into the nearest
 * sector, which is where the variation in a logo like Theodo's actually lives.
 */
const bezelInnerRadius = 0.34;
/**
 * Peak chroma beneath which a logo has no colour of its own. Past this point the
 * dominant hue is being recovered from rounding error, and a bezel built on it
 * belongs to no icon at all — Thought Machine's pure greyscale mark resolved to
 * a confident teal before this guard existed.
 */
const bezelAchromaticChroma = 0.02;
/** What an achromatic logo borrows instead: the warm hue the ink scale is built on. */
const bezelPaperHue = 74;
/**
 * The ring sits on ivory paper, not on top of the icon, so it wants mid
 * lightness: dark enough to hold an edge against the sheet, light enough that
 * the gloss drawn over it still reads as light on glass. An earlier, paler band
 * all but vanished at nav size.
 */
const bezelRimMinLightness = 0.58;
const bezelRimMaxLightness = 0.85;
/**
 * The hairline is capped well below the paper's lightness so a white logo still
 * has an outline instead of dissolving into the sheet.
 */
const bezelEdgeMaxLightness = 0.68;

const helmlabGen = new Helmlab().gen;

function toHexChannel(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0");
}

function toHex(red: number, green: number, blue: number) {
  return `#${toHexChannel(red)}${toHexChannel(green)}${toHexChannel(blue)}`;
}

function toLch(hex: string): Lch {
  const [lightness = 0, chroma = 0, hue = 0] = Array.from(helmlabGen.toLch(helmlabGen.fromHex(hex)));

  return { chroma, hue, lightness };
}

function fromLch(lightness: number, chroma: number, hue: number): string {
  return helmlabGen.toHex(helmlabGen.gamutMap(helmlabGen.fromLch([lightness, chroma, hue])));
}

function interpolateHue(from: number, to: number, t: number) {
  const delta = ((((to - from) % 360) + 540) % 360) - 180;

  return from + delta * t;
}

/**
 * Reads an image the same way the browser will: cropped square to `cover`, so a
 * sample's colour lines up with the stretch of image drawn in front of it.
 */
async function readSquarePixels(inputPath: string) {
  const { data } = await sharp(inputPath)
    .rotate()
    .ensureAlpha()
    .resize(bezelSampleSize, bezelSampleSize, { fit: "cover", position: "centre" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels: Pixel[] = [];

  for (let offset = 0; offset < data.length; offset += 4) {
    // Transparent corners belong to the icon's own rounded mask, not to its
    // colour, and averaging them in would drag every sector toward black.
    if ((data[offset + 3] ?? 0) < 128) {
      continue;
    }

    const index = offset / 4;

    pixels.push({
      blue: data[offset + 2] ?? 0,
      green: data[offset + 1] ?? 0,
      red: data[offset] ?? 0,
      x: index % bezelSampleSize,
      y: Math.floor(index / bezelSampleSize),
    });
  }

  return pixels;
}

/**
 * The colour a logo would name as its own.
 *
 * Weighted by chroma squared rather than by pixel count, because the colour a
 * logo is known by is rarely the colour most of it is made of: Theodo's icon is
 * 99% white card and the 1% that matters is the orange mark.
 */
function measureKeyHue(samples: Lch[]) {
  let x = 0;
  let y = 0;

  for (const { chroma, hue } of samples) {
    const weight = chroma * chroma;

    x += Math.cos((hue * Math.PI) / 180) * weight;
    y += Math.sin((hue * Math.PI) / 180) * weight;
  }

  if (x === 0 && y === 0) {
    return bezelPaperHue;
  }

  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function accumulateSectors(pixels: Pixel[], lchFor: (pixel: Pixel) => Lch): Sector[] {
  const sectors: Sector[] = Array.from({ length: bezelSectorCount }, () => ({
    chroma: 0,
    lightness: 0,
    weight: 0,
    x: 0,
    y: 0,
  }));

  for (const pixel of pixels) {
    const u = ((pixel.x + 0.5) / bezelSampleSize) * 2 - 1;
    const v = ((pixel.y + 0.5) / bezelSampleSize) * 2 - 1;
    // Chebyshev distance, not Euclidean: the frame being filled is a square, so
    // "how close to the border" means the nearer of the two axes, not the radius.
    const distance = Math.max(Math.abs(u), Math.abs(v));

    if (distance < bezelInnerRadius) {
      continue;
    }

    // Angle measured from twelve o'clock clockwise, matching `conic-gradient`'s
    // own zero, so a sector lands on the arc of rim it was read from.
    let angle = Math.atan2(u, -v);

    if (angle < 0) {
      angle += Math.PI * 2;
    }

    const { chroma, hue, lightness } = lchFor(pixel);
    const index = Math.min(bezelSectorCount - 1, Math.floor((angle / (Math.PI * 2)) * bezelSectorCount));
    const reach = 0.35 + (distance - bezelInnerRadius) / (1 - bezelInnerRadius);
    const weight = reach * (1 + chroma * 10);
    const sector = sectors[index];

    if (!sector) {
      continue;
    }

    sector.chroma += chroma * weight;
    sector.lightness += lightness * weight;
    sector.weight += weight;
    sector.x += Math.cos((hue * Math.PI) / 180) * chroma * chroma;
    sector.y += Math.sin((hue * Math.PI) / 180) * chroma * chroma;
  }

  return sectors;
}

/**
 * Blurs the ring across neighbouring sectors. Twelve hard readings would render
 * as twelve facets; a logo's colour should bleed around its frame rather than
 * step around it, and this is cheaper and steadier than blurring in the browser.
 */
function smoothSectors(sectors: Sector[], fallback: Lch): Lch[] {
  const kernel = [0.25, 0.5, 0.25];

  return sectors.map((_, index) => {
    let chroma = 0;
    let lightness = 0;
    let x = 0;
    let y = 0;

    for (const [offset, weight] of kernel.entries()) {
      const neighbour = sectors[(index + offset - 1 + bezelSectorCount) % bezelSectorCount];

      if (!neighbour) {
        continue;
      }

      const neighbourChroma = neighbour.weight ? neighbour.chroma / neighbour.weight : fallback.chroma;
      const neighbourHue =
        neighbour.x || neighbour.y
          ? ((Math.atan2(neighbour.y, neighbour.x) * 180) / Math.PI + 360) % 360
          : fallback.hue;

      chroma += neighbourChroma * weight;
      lightness += (neighbour.weight ? neighbour.lightness / neighbour.weight : fallback.lightness) * weight;
      x += Math.cos((neighbourHue * Math.PI) / 180) * weight * neighbourChroma;
      y += Math.sin((neighbourHue * Math.PI) / 180) * weight * neighbourChroma;
    }

    return {
      chroma,
      hue: x || y ? ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 : fallback.hue,
      lightness,
    };
  });
}

/** A memoised pixel → LCh reader; icons repeat a handful of colours thousands of times. */
function createLchReader() {
  const cache = new Map<number, Lch>();

  return (pixel: Pixel): Lch => {
    const key = (pixel.red << 16) | (pixel.green << 8) | pixel.blue;
    let value = cache.get(key);

    if (!value) {
      value = toLch(toHex(pixel.red, pixel.green, pixel.blue));
      cache.set(key, value);
    }

    return value;
  };
}

export async function createBezel(inputPath: string): Promise<Bezel | undefined> {
  const pixels = await readSquarePixels(inputPath);

  if (pixels.length === 0) {
    return undefined;
  }

  const lchFor = createLchReader();
  const samples = pixels.map(lchFor);
  const peakChroma = samples.reduce((peak, sample) => Math.max(peak, sample.chroma), 0);
  const achromatic = peakChroma < bezelAchromaticChroma;
  const keyHue = achromatic ? bezelPaperHue : measureKeyHue(samples);

  let lightnessTotal = 0;
  let chromaTotal = 0;
  let weightTotal = 0;

  for (const { chroma, lightness } of samples) {
    const weight = 1 + chroma * 6;

    chromaTotal += chroma * weight;
    lightnessTotal += lightness * weight;
    weightTotal += weight;
  }

  const fallback = {
    chroma: achromatic ? 0 : chromaTotal / weightTotal,
    hue: keyHue,
    lightness: lightnessTotal / weightTotal,
  };
  const sectors = smoothSectors(accumulateSectors(pixels, lchFor), fallback);

  /*
   * Hue survives untouched and chroma very nearly so — those two are what make a
   * rim read as *this* logo's rim. Only lightness is moved: dark logos are
   * lifted toward the middle and light ones pulled gently down, so every ring
   * lands where it holds against both the paper and its own icon. An earlier
   * pass normalised all three into one narrow band and turned Cardiff's crimson
   * and Garry's Mod's cobalt into the same dusty mauve.
   */
  const toRimStop = ({ chroma, hue, lightness }: Lch) =>
    fromLch(
      Math.max(
        bezelRimMinLightness,
        Math.min(
          bezelRimMaxLightness,
          lightness < 0.5 ? lightness + (0.5 - lightness) * 0.5 : lightness - (lightness - 0.5) * 0.2,
        ),
      ),
      achromatic ? 0.014 : Math.max(0.04, Math.min(0.17, chroma * 1.15)),
      achromatic ? bezelPaperHue : interpolateHue(keyHue, hue, 0.85),
    );

  return {
    /*
     * The hairline that separates the squircle from the sheet, and the flat
     * colour behind the image. The latter matters for icons that carry their own
     * rounded mask: where their corners are cut away this shows through instead
     * of the paper, so our corner radius never has to agree with theirs.
     */
    edge: fromLch(
      Math.min(bezelEdgeMaxLightness, Math.max(0.4, fallback.lightness - (fallback.lightness - 0.5) * 0.6)),
      achromatic ? 0.014 : Math.max(0.03, fallback.chroma * 1.05),
      keyHue,
    ),
    fill: fromLch(fallback.lightness, achromatic ? 0 : fallback.chroma, keyHue),
    rim: sectors.map(toRimStop),
  };
}
