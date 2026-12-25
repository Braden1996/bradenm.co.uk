import { pixelColour } from "./cover-ink";

/** A shelf by colour runs through the spectrum, then from paper to ink. */
const SPECTRUM = ["red", "orange", "yellow", "green", "blue", "purple", "pink", "brown", "white", "grey", "black"];
const PLAIN = new Set(["white", "grey", "black", "brown"]);
/** How much of a cover a colour must take up before anybody would call the book that colour. */
const SHARE = { plain: 0.38, bright: 0.24 };
/** A bright colour is remembered over a larger plain one. */
const BRIGHT = 2.2;

function nameColour(lightness: number, chroma: number, hue: number): string {
  if (lightness < 0.27 || (lightness < 0.36 && chroma < 0.05)) return "black";
  if (chroma < 0.035 || (chroma < 0.06 && lightness > 0.84)) return lightness > 0.8 ? "white" : "grey";
  if (hue < 12 || hue >= 345) return lightness > 0.62 ? "pink" : "red";
  if (hue < 36) return lightness > 0.76 ? "pink" : chroma > 0.11 ? "red" : "brown";
  if (hue < 72) return chroma > 0.12 && lightness > 0.6 ? "orange" : "brown";
  if (hue < 112) return lightness > 0.7 && chroma > 0.08 ? "yellow" : lightness > 0.8 ? "white" : "brown";
  if (hue < 190) return "green";
  if (hue < 288) return "blue";
  return hue < 325 || lightness < 0.5 ? "purple" : "pink";
}

export interface CoverColours {
  /** The colours somebody would describe this cover by, the strongest first. */
  names: string[];
  /** Sorts covers into a spectrum. */
  position: number;
}

export function coloursFromPixels(pixels: Uint8Array): CoverColours {
  const areas = new Map<string, { share: number; x: number; y: number; lightness: number }>();
  const each = 3 / pixels.length;
  for (let index = 0; index + 2 < pixels.length; index += 3) {
    const { lightness, chroma, hue } = pixelColour(pixels[index] ?? 0, pixels[index + 1] ?? 0, pixels[index + 2] ?? 0);
    const name = nameColour(lightness, chroma, hue);
    const area = areas.get(name) ?? { share: 0, x: 0, y: 0, lightness: 0 };
    area.share += each;
    area.x += Math.cos((hue * Math.PI) / 180) * chroma;
    area.y += Math.sin((hue * Math.PI) / 180) * chroma;
    area.lightness += lightness * each;
    areas.set(name, area);
  }
  const weigh = (name: string, share: number) => (PLAIN.has(name) ? share : share * BRIGHT);
  const ranked = [...areas].toSorted((a, b) => weigh(b[0], b[1].share) - weigh(a[0], a[1].share));
  const names = ranked.flatMap(([name, { share }]) =>
    share >= (PLAIN.has(name) ? SHARE.plain : SHARE.bright) ? [name] : [],
  );
  const [first] = ranked;
  if (!first) return { names, position: SPECTRUM.length };
  const [name, area] = first;
  const hue = ((Math.atan2(area.y, area.x) * 180) / Math.PI + 375) % 360;
  // Bright covers follow their hue; plain ones go from light to dark.
  const within = PLAIN.has(name) ? 1 - area.lightness / area.share : hue / 360;
  return {
    names: names.length ? names : [name],
    position: SPECTRUM.indexOf(name) + Math.min(0.999, Math.max(0, within)),
  };
}
