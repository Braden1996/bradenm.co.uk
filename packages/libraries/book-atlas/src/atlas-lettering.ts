import { CanvasTexture, Color, SRGBColorSpace } from "three";

import type { AtlasBook } from "@bradenm/bookshelf/atlas-layout";
import type { BookDetails } from "@bradenm/bookshelf/book-details";

/** What is printed on the parts of a cover no scan shows. */
export type AtlasBlurb = Pick<BookDetails, "description" | "publisher" | "categories">;

interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Swatch {
  count: number;
  red: number;
  green: number;
  blue: number;
}

const INK = new Color(0x231d17);
const CREAM = new Color(0xf6eedd);
const RECOLETA = { family: "Recoleta, Georgia, serif", weight: 600, capitals: false, tracking: 0 };
const FACES = [
  RECOLETA,
  { family: "Newsreader, Georgia, serif", weight: 400, capitals: false, tracking: 0.01 },
  { family: '"Source Sans 3", system-ui, sans-serif', weight: 700, capitals: true, tracking: 0.05 },
];

let sampler: CanvasRenderingContext2D | null | undefined;

/**
 * The colours of part of an image, most common first. The canvas stays on the CPU, because
 * reading a pixel back from a GPU canvas waits for every queued frame to finish.
 */
function swatches(image: HTMLImageElement, crop: Crop, columns: number, rows: number): Swatch[] {
  if (sampler === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 36;
    sampler = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!sampler) return [];
  sampler.clearRect(0, 0, columns, rows);
  sampler.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, columns, rows);
  const pixels = sampler.getImageData(0, 0, columns, rows).data;
  const found = new Map<number, Swatch>();
  for (let index = 0; index < pixels.length; index += 4) {
    const [red = 0, green = 0, blue = 0] = pixels.subarray(index, index + 3);
    const key = ((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5);
    const swatch = found.get(key) ?? { count: 0, red: 0, green: 0, blue: 0 };
    swatch.count += 1;
    swatch.red += red;
    swatch.green += green;
    swatch.blue += blue;
    found.set(key, swatch);
  }
  return [...found.values()].toSorted((a, b) => b.count - a.count);
}

function colour({ count, red, green, blue }: Swatch) {
  const scale = 1 / (255 * count);
  return new Color().setRGB(red * scale, green * scale, blue * scale, SRGBColorSpace);
}

/** The colour a cover carries round its spine: the commonest one down its bound edge, never a muddy average. */
export function sampleBinding(image: HTMLImageElement, crop: Crop): Color {
  const strip = { x: crop.x, y: crop.y, width: Math.max(1, crop.width * 0.05), height: crop.height };
  const [first] = swatches(image, strip, 4, 32);
  return first ? colour(first) : new Color(0x655b4c);
}

function luminance({ r, g, b }: Color) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Color, b: Color) {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** A second colour from the cover that reads clearly on its binding at a title's size, or plain ink or cream. */
function sampleInk(image: HTMLImageElement, crop: Crop, ground: Color): Color {
  const plain = contrast(INK, ground) > contrast(CREAM, ground) ? INK : CREAM;
  let best = plain;
  let bestScore = 0;
  for (const swatch of swatches(image, crop, 24, 36)) {
    if (swatch.count < 9) break;
    const candidate = colour(swatch);
    if (contrast(candidate, ground) < 3.2) continue;
    const { s, l } = candidate.getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
    const score = Math.sqrt(swatch.count) * (0.35 + s * (1 - Math.abs(l * 2 - 1)));
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

export interface AtlasPalette {
  ground: string;
  ink: string;
}

export function samplePalette(image: HTMLImageElement, crop: Crop, ground: Color): AtlasPalette {
  return { ground: `#${ground.getHexString()}`, ink: `#${sampleInk(image, crop, ground).getHexString()}` };
}

function printed(canvas: HTMLCanvasElement) {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 16;
  return texture;
}

function faceOf(book: AtlasBook) {
  return FACES[(book.profile.seed >>> 7) % FACES.length] ?? RECOLETA;
}

/** The part of a title that is its name, without the explanation after the colon. */
function shortTitle(book: AtlasBook) {
  return book.title.split(":")[0]?.trim() || book.title;
}

function wrap(context: CanvasRenderingContext2D, text: string, room: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const longer = line ? `${line} ${word}` : word;
    if (line && context.measureText(longer).width > room) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  if (line) lines.push(line);
  return lines;
}

/** The title and author along the spine, on the binding's own colour. */
export function spineTexture(book: AtlasBook, palette: AtlasPalette): CanvasTexture {
  const { height, depth, hardback } = book.profile;
  const canvas = document.createElement("canvas");
  canvas.height = 2048;
  // A rounded spine is longer across than it is deep.
  canvas.width = Math.max(96, Math.round((2048 * depth * (hardback ? 1.25 : 1)) / height));
  const context = canvas.getContext("2d");
  if (!context) return printed(canvas);
  const across = canvas.width;
  const face = faceOf(book);
  context.fillStyle = palette.ground;
  context.fillRect(0, 0, across, canvas.height);
  context.translate(across / 2, 0);
  context.rotate(Math.PI / 2);
  context.fillStyle = palette.ink;
  context.textBaseline = "middle";
  const set = (size: number, weight: number) => {
    context.font = `${weight} ${size}px ${face.family}`;
    context.letterSpacing = `${(size * face.tracking).toFixed(1)}px`;
  };
  const write = (text: string, weight: number, largest: number, start: number, room: number, lines: number) => {
    const words = face.capitals ? text.toUpperCase() : text;
    let size = largest;
    let set_ = [words];
    // Take a second line before letting a long title grow small.
    for (; size > 26; size *= 0.94) {
      set(size, weight);
      set_ = wrap(context, words, room);
      if (set_.length <= lines && set_.length * size * 1.04 <= across * 0.74) {
        if (set_.every((line) => context.measureText(line).width <= room)) break;
      }
    }
    const leading = size * 1.04;
    set_.slice(0, lines).forEach((line, index, all) => {
      context.fillText(line, start, (all.length / 2 - index - 0.5) * -leading, room);
    });
  };
  context.textAlign = "left";
  write(shortTitle(book), face.weight, Math.min(168, across * 0.56), 150, 1130, 2);
  context.textAlign = "right";
  context.globalAlpha = 0.9;
  write(book.author, Math.min(face.weight, 600), Math.min(84, across * 0.34), 2048 - 150, 500, 2);
  if (hardback) {
    context.globalAlpha = 0.7;
    for (const at of [74, 88, 2048 - 88, 2048 - 74]) context.fillRect(at - 2, -across / 2, 4, across);
  }
  return printed(canvas);
}

/** The catalogue cuts long descriptions short. Stop at the last sentence that survived, if one did. */
function wholeSentences(text: string) {
  if (!/(?:…|\.\.\.)$/.test(text)) return text;
  const last = Math.max(text.lastIndexOf(". "), text.lastIndexOf("? "), text.lastIndexOf("! "));
  return last > 40 ? text.slice(0, last + 1) : text;
}

/**
 * The back cover. Its words are the catalogue's own description, publisher and subject, so
 * a book we know little about has a quiet back rather than an invented one.
 */
export function backTexture(book: AtlasBook, palette: AtlasPalette, blurb: AtlasBlurb | null): CanvasTexture {
  const { width, height } = book.profile;
  const canvas = document.createElement("canvas");
  canvas.height = 1536;
  canvas.width = Math.round((1536 * width) / height);
  const context = canvas.getContext("2d");
  if (!context) return printed(canvas);
  const margin = Math.round(canvas.width * 0.12);
  const room = canvas.width - margin * 2;
  const face = faceOf(book);
  context.fillStyle = palette.ground;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = palette.ink;
  context.textBaseline = "alphabetic";
  let y = margin * 1.15;
  const paragraph = (text: string, font: string, size: number, leading: number, most: number) => {
    context.font = font;
    const lines = wrap(context, text, room);
    for (const line of lines.slice(0, most)) {
      y += size * leading;
      context.fillText(line, margin, y, room);
    }
  };
  const subject = blurb?.categories?.[0];
  if (subject) {
    context.globalAlpha = 0.75;
    context.letterSpacing = "3px";
    paragraph(subject.toUpperCase(), '600 26px "Source Sans 3", system-ui, sans-serif', 26, 1.2, 1);
    context.letterSpacing = "0px";
    y += 34;
  }
  context.globalAlpha = 1;
  if (blurb?.description) {
    const name = face.capitals ? shortTitle(book).toUpperCase() : shortTitle(book);
    paragraph(name, `${face.weight} 66px ${face.family}`, 66, 1.12, 4);
    y += 40;
    context.globalAlpha = 0.92;
    paragraph(wholeSentences(blurb.description), "400 48px Newsreader, Georgia, serif", 48, 1.4, 14);
  } else {
    y = canvas.height * 0.3;
    const name = face.capitals ? shortTitle(book).toUpperCase() : shortTitle(book);
    paragraph(name, `${face.weight} 92px ${face.family}`, 92, 1.1, 6);
  }
  context.globalAlpha = 0.8;
  const foot = canvas.height - margin;
  context.fillRect(margin, foot - 62, room, 2);
  context.font = '600 27px "Source Sans 3", system-ui, sans-serif';
  context.fillText(book.author, margin, foot - 14, room * 0.58);
  if (blurb?.publisher) {
    context.textAlign = "right";
    context.fillText(blurb.publisher, canvas.width - margin, foot - 14, room * 0.38);
  }
  return printed(canvas);
}
