import path from "node:path";

import sharp from "sharp";

import { HALF_PIXELS, PIXELS, WIDTH, type Point } from "@bradenm/portrait-dots/frame";
import type { Story } from "@bradenm/portrait-dots/story";

import { blur, plane, type Plane } from "./blur";
import { readTones, type Tones } from "./tones";

/** The story's pictures, toned to match the portrait and joined to it at their edges. */
export interface StoryTones {
  readonly mouth: Plane;
  /** The cup from full to empty, and where in the frame it applies. */
  readonly cups: readonly Plane[];
  readonly cupArea: Plane;
  readonly ending: Plane;
  readonly endingArea: Plane;
  /** The portrait itself, with enough ink for the fullest the cup ever is. */
  readonly body: Plane;
  readonly inside: Plane;
}

const at = (values: Plane, pixel: number) => values[pixel] ?? 0;

/** The cup's edge is feathered over this many pixels, and the area it applies to stops short of its frame. */
const FEATHER = 10;
/** Less than this much of the cup's area is not worth changing a dot for. */
const TRACE = 0.02;

async function readFrame(file: string) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width * info.height !== PIXELS) throw new Error(`${path.basename(file)} is not the size of the frame`);
  return new Uint8Array(data);
}

async function readArea(file: string): Promise<Plane> {
  const data = await sharp(file).greyscale().raw().toBuffer();
  return plane((pixel) => (data[pixel] ?? 0) / 255);
}

function insideShape(corners: readonly Point[], x: number, y: number) {
  let inside = false;
  for (const [index, [toX, toY]] of corners.entries()) {
    const [fromX, fromY] = corners.at(index - 1) ?? [toX, toY];
    if (toY > y !== fromY > y && x < ((fromX - toX) * (y - toY)) / (fromY - toY) + toX) inside = !inside;
  }
  return inside;
}

/**
 * A bright thing changes how the tones around it read, so the area that changes is grown to take in a little of
 * the surroundings.
 */
function growCupArea(drawn: Plane, { cup }: Story) {
  const [left, top, width, height] = cup.rect;
  const grown = blur(
    blur(drawn, 7).map((value) => (value > 0.06 ? 1 : 0)),
    5,
  );
  return plane((pixel) => {
    const x = (pixel % WIDTH) - left;
    const y = Math.floor(pixel / WIDTH) - top;
    const edge = Math.min(x, y, width - 1 - x, height - 1 - y);
    return edge <= 1 ? 0 : at(grown, pixel) * Math.min(1, edge / FEATHER);
  });
}

/** Each stage was toned with its own things in view. Near its edge it takes on the level of what surrounds it. */
function joinCups(cups: readonly Plane[], area: Plane, body: Plane) {
  const outside = area.map((value) => (value <= TRACE ? 1 : 0));
  const far = blur(outside, 14);
  const near = blur(outside, 9);
  return cups.map((cup) => {
    const off = blur(
      plane((pixel) => at(outside, pixel) * (at(body, pixel) - at(cup, pixel))),
      14,
    );
    return plane((pixel) => {
      if (outside[pixel]) return at(cup, pixel);
      const change = (at(off, pixel) / Math.max(at(far, pixel), 0.02)) * Math.min(1, at(near, pixel) * 2.2);
      return Math.max(0, at(cup, pixel) + change);
    });
  });
}

export async function readStoryTones(folder: string, story: Story, portrait: Tones): Promise<StoryTones> {
  const toned = async (name: string) => {
    const frame = await readFrame(path.join(folder, `${name}.png`));
    return readTones(frame, portrait.levels).ink;
  };
  const [drawnArea, endingArea] = await Promise.all([
    readArea(path.join(folder, "cup-mask.png")),
    readArea(path.join(folder, "sad-mask.png")),
  ]);
  const cupArea = growCupArea(drawnArea, story);
  const stages: Plane[] = [];
  for (let stage = 0; stage <= story.servings; stage += 1) stages.push(await toned(`cup${stage}`));
  const cups = joinCups(stages, cupArea, portrait.ink);

  // There are enough dots for the fullest cup, except where something stands only until the end.
  const last = blur(cups.at(-1) ?? portrait.ink, 2);
  const most = plane((pixel) =>
    insideShape(story.cup.lastStage, pixel % WIDTH, Math.floor(pixel / WIDTH))
      ? at(last, pixel)
      : Math.max(0.05, ...cups.map((cup) => at(cup, pixel))),
  );
  const withCup = (tones: Plane) =>
    plane((pixel) => at(tones, pixel) * (1 - at(cupArea, pixel)) + at(most, pixel) * at(cupArea, pixel));
  return {
    mouth: withCup(await toned("mouth")),
    cups,
    cupArea,
    ending: await toned("sad"),
    endingArea,
    body: withCup(portrait.ink),
    inside: plane((pixel) => (at(cupArea, pixel) > TRACE ? 1 : at(portrait.inside, pixel))),
  };
}

/** A half-size outline: 1 wherever at least half of the four pixels it stands for are inside. */
export function halfSize(inside: Plane): Uint8Array {
  const half = new Uint8Array(HALF_PIXELS);
  for (let cell = 0; cell < HALF_PIXELS; cell += 1) {
    const across = WIDTH / 2;
    const corner = Math.floor(cell / across) * 2 * WIDTH + (cell % across) * 2;
    const filled =
      at(inside, corner) + at(inside, corner + 1) + at(inside, corner + WIDTH) + at(inside, corner + WIDTH + 1);
    half[cell] = filled >= 2 ? 1 : 0;
  }
  return half;
}
