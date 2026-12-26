import { PHOTO_SHIFT, PHOTO_ZOOM } from "@bradenm/portrait-canvas/look";
import type { BrushPoint } from "@bradenm/portrait-dots/brush-path";
import { frontAboutStrokes, MEDIA_TO_STAGE_X, rearAboutBlocks } from "@bradenm/portrait-dots/collage";
import { HALF_HEIGHT, HALF_WIDTH } from "@bradenm/portrait-dots/frame";
import { smoothstep } from "@bradenm/portrait-dots/story-pose";

import { CONTACT_ALPHA, createSmearTrail, HEIGHT, WIDTH, type SmearContact, type SmearMark } from "./about-smear-trail";

const MAX_ALPHA = 0.18;
/** Bare paper that the renderer leaves between the figure and the paint. */
const GAP_RADIUS = 12;

interface PixelSurface {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

function hash(x: number, y: number) {
  let value = Math.imul(x, 0x27d4_eb2d) ^ Math.imul(y, 0x1656_67b1);
  value = Math.imul(value ^ (value >>> 15), 0x85eb_ca6b);
  return ((value ^ (value >>> 13)) >>> 0) / 0xffff_ffff;
}

function makeCanvas(width: number, height: number, read = false) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: read });
  if (!context) throw new Error("Portrait paint needs a canvas context");
  return { canvas, context };
}

function readImage(image: HTMLImageElement): PixelSurface {
  const { canvas, context } = makeCanvas(image.naturalWidth, image.naturalHeight, true);
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

// Bilinear samples agree with the original GPU texture, including its holes.
function channelAt(surface: PixelSurface, u: number, v: number, channel: number) {
  const x = Math.max(0, Math.min(surface.width - 1, u * surface.width - 0.5));
  const y = Math.max(0, Math.min(surface.height - 1, v * surface.height - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(surface.width - 1, x0 + 1);
  const y1 = Math.min(surface.height - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const top =
    (surface.data[(y0 * surface.width + x0) * 4 + channel] ?? 0) * (1 - tx) +
    (surface.data[(y0 * surface.width + x1) * 4 + channel] ?? 0) * tx;
  const bottom =
    (surface.data[(y1 * surface.width + x0) * 4 + channel] ?? 0) * (1 - tx) +
    (surface.data[(y1 * surface.width + x1) * 4 + channel] ?? 0) * tx;
  return top * (1 - ty) + bottom * ty;
}

function ramp(value: number, stops: readonly (readonly [number, number])[]) {
  for (let index = 1; index < stops.length; index += 1) {
    const before = stops[index - 1];
    const after = stops[index];
    if (before && after && value <= after[0]) {
      const t = Math.max(0, (value - before[0]) / (after[0] - before[0]));
      return before[1] + (after[1] - before[1]) * t;
    }
  }
  return 0;
}

// These are the CSS masks on the media clip; the footer has its own unmasked clip.
const VERTICAL_MASK = [
  [0, 0],
  [0.015, 0.55],
  [0.04, 1],
  [0.82, 1],
  [0.87, 0.85],
  [0.91, 0.55],
  [0.945, 0.25],
  [0.97, 0.08],
  [1, 0],
] as const;
const HORIZONTAL_MASK = [
  [0, 0],
  [0.015, 0.55],
  [0.045, 1],
  [0.955, 1],
  [0.985, 0.55],
  [1, 0],
] as const;

/**
 * Persistent, low-opacity dry smears, composited behind the moving dark ink.
 * @param shapes the outlines of the arm, spoon and body, as `growDots` returns them.
 */
export function createPortraitPaintSmear(
  images: Record<"green" | "blue" | "foot", HTMLImageElement>,
  shapes: Uint8Array,
) {
  const { canvas, context } = makeCanvas(WIDTH, HEIGHT);
  const pixels = context.createImageData(WIDTH, HEIGHT);
  const grain = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) grain[y * WIDTH + x] = hash(x, y) * 255;
  }
  const outlines: PixelSurface = { data: shapes, width: HALF_WIDTH, height: HALF_HEIGHT };
  const palette = [
    { rect: frontAboutStrokes.foot.rect, surface: readImage(images.foot), rear: false },
    { rect: rearAboutBlocks.blue.rect, surface: readImage(images.blue), rear: true },
    { rect: rearAboutBlocks.green.rect, surface: readImage(images.green), rear: true },
  ];
  let dirtyLeft = WIDTH;
  let dirtyTop = HEIGHT;
  let dirtyRight = 0;
  let dirtyBottom = 0;

  /** How much of the arm or the body is at a place on the stage. */
  function figureAt(x: number, y: number) {
    const u = ((x - MEDIA_TO_STAGE_X) / 1200 - 0.5) / PHOTO_ZOOM + 0.5 - PHOTO_SHIFT;
    const v = (y / HEIGHT - 0.5) / PHOTO_ZOOM + 0.5;
    return Math.max(channelAt(outlines, u, v, 0), channelAt(outlines, u, v, 2)) / 255;
  }

  function visibilityAt(x: number, y: number) {
    let mask = figureAt(x, y);
    for (let index = 0; index < 8; index += 1) {
      const angle = (index * Math.PI) / 4;
      mask = Math.max(mask, figureAt(x + Math.cos(angle) * GAP_RADIUS, y + Math.sin(angle) * GAP_RADIUS));
    }
    return (1 - smoothstep(0.05, 0.55, mask)) * ramp(x / WIDTH, HORIZONTAL_MASK) * ramp(y / HEIGHT, VERTICAL_MASK);
  }

  function sample([x, y]: BrushPoint): SmearContact | undefined {
    for (const { rect, surface, rear } of palette) {
      const u = (x - MEDIA_TO_STAGE_X - rect.left) / rect.width;
      const v = (y - rect.top) / rect.height;
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
      let alpha = channelAt(surface, u, v, 3) / 255;
      if (alpha < CONTACT_ALPHA) continue;
      if (rear) alpha *= visibilityAt(x, y);
      if (alpha < CONTACT_ALPHA) continue;
      return {
        pigment: [channelAt(surface, u, v, 0), channelAt(surface, u, v, 1), channelAt(surface, u, v, 2)],
        alpha,
      };
    }
    return undefined;
  }

  function deposit({ from, to, pigment, load }: SmearMark) {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const distance = Math.hypot(dx, dy);
    if (distance === 0) return;
    const tx = dx / distance;
    const ty = dy / distance;
    const radius = 10 * (0.3 + 0.7 * load);
    const left = Math.max(0, Math.floor(Math.min(from[0], to[0]) - radius));
    const top = Math.max(0, Math.floor(Math.min(from[1], to[1]) - radius));
    const right = Math.min(WIDTH, Math.ceil(Math.max(from[0], to[0]) + radius));
    const bottom = Math.min(HEIGHT, Math.ceil(Math.max(from[1], to[1]) + radius));
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const along = (x + 0.5 - from[0]) * tx + (y + 0.5 - from[1]) * ty;
        if (along < 0 || along > distance + 0.5) continue;
        const across = -(x + 0.5 - from[0]) * ty + (y + 0.5 - from[1]) * tx;
        if (Math.abs(across) > radius) continue;
        const paper = (grain[y * WIDTH + x] ?? 0) / 255;
        if (paper < 0.25 + (1 - load) * 0.48) continue;
        const bristle = hash(Math.floor(across / 2.4), Math.floor((x * tx + y * ty) / 18));
        if (bristle < 0.2) continue;
        const edge = 1 - (Math.abs(across) / radius) ** 3;
        const amount = Math.min(MAX_ALPHA, 0.17 * load ** 1.2 * edge * (0.7 + 0.3 * paper));
        const offset = (y * WIDTH + x) * 4;
        const oldAlpha = (pixels.data[offset + 3] ?? 0) / 255;
        // A rubbed patch can mix colour, but repeated scrubbing cannot make a
        // solid stripe. Paper and the original collage always show through.
        const alpha = Math.max(oldAlpha, amount);
        const mix = amount / Math.max(oldAlpha + amount, 0.001);
        for (let channel = 0; channel < 3; channel += 1) {
          const old = pixels.data[offset + channel] ?? 0;
          pixels.data[offset + channel] = old + ((pigment[channel] ?? 0) - old) * mix;
        }
        pixels.data[offset + 3] = Math.round(alpha * 255);
        dirtyLeft = Math.min(dirtyLeft, x);
        dirtyTop = Math.min(dirtyTop, y);
        dirtyRight = Math.max(dirtyRight, x + 1);
        dirtyBottom = Math.max(dirtyBottom, y + 1);
      }
    }
  }

  const trail = createSmearTrail(sample, deposit);
  return {
    canvas,
    move(from: BrushPoint, to: BrushPoint) {
      dirtyLeft = WIDTH;
      dirtyTop = HEIGHT;
      dirtyRight = 0;
      dirtyBottom = 0;
      trail.move(from, to);
      if (dirtyRight <= dirtyLeft || dirtyBottom <= dirtyTop) return false;
      context.putImageData(pixels, 0, 0, dirtyLeft, dirtyTop, dirtyRight - dirtyLeft, dirtyBottom - dirtyTop);
      return true;
    },
    lift: trail.lift,
    reset() {
      trail.lift();
      pixels.data.fill(0);
      context.clearRect(0, 0, WIDTH, HEIGHT);
    },
  };
}
