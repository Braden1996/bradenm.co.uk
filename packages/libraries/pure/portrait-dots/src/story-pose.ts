import type { Span, Story } from "./story";
import { MOTION_FIELDS } from "./story-sheet";

/** Twelve points: for each of the arm's four joints, how far it moves and how that changes across and down it. */
export const ARM_NUMBERS = 24;
/** The motion is kept as whole numbers: a pixel is 32 of them, and a whole turn unit of the spoon is 4096. */
const PLACE_UNIT = 32;
const TURN_UNIT = 4096;
const TURN_FIELD = 26;

export interface CarriedPose {
  readonly x: number;
  readonly y: number;
  readonly turn: number;
  readonly size: number;
}

/** Where everything that moves is at one moment. */
export interface StoryPose {
  readonly arm: Float32Array;
  readonly spoon: CarriedPose;
  readonly scoop: CarriedPose;
  readonly head: readonly [x: number, y: number, turn: number];
  readonly mouthOpen: number;
  readonly spoonLoaded: number;
  /** Which two pictures of the arm to blend, and how far. */
  readonly armPictures: readonly [from: number, to: number, share: number];
}

export function smoothstep(from: number, to: number, value: number): number {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
}

function during([starts, full, ends, gone]: Span, time: number) {
  return smoothstep(starts, full, time) * (1 - smoothstep(ends, gone, time));
}

/** The motion at a moment between keys, along a curve that passes through every one of them. */
function readMotion(motion: Int16Array, position: number) {
  const keys = motion.length / MOTION_FIELDS;
  const first = Math.floor(position);
  const share = position - first;
  const numbers = new Float32Array(MOTION_FIELDS);
  for (let field = 0; field < MOTION_FIELDS; field += 1) {
    const key = (index: number) =>
      (motion[(((index % keys) + keys) % keys) * MOTION_FIELDS + field] ?? 0) /
      (field >= TURN_FIELD ? TURN_UNIT : PLACE_UNIT);
    const [before, from, to, after] = [key(first - 1), key(first), key(first + 1), key(first + 2)];
    numbers[field] =
      from +
      0.5 *
        share *
        (to - before + share * (2 * before - 5 * from + 4 * to - after + share * (3 * (from - to) + after - before)));
  }
  return numbers;
}

function armPictures({ arm, length }: Story, time: number): StoryPose["armPictures"] {
  const { poses } = arm;
  const next = poses.findIndex((at) => time < at);
  const to = next === -1 ? 0 : next;
  const from = (to + poses.length - 1) % poses.length;
  const start = poses[from] ?? 0;
  const end = poses[to] ?? 0;
  const gap = (end - start + length) % length;
  return [from, to, smoothstep(0, 1, ((time - start + length) % length) / gap)];
}

/** @param eaten servings gone from the cup, which the spoon has to reach further for. */
export function poseAt(story: Story, motion: Int16Array, time: number, eaten: number): StoryPose {
  const { head, length, servings, spoon } = story;
  const now = ((time % length) + length) % length;
  const numbers = readMotion(motion, (now / length) * (motion.length / MOTION_FIELDS));
  const arm = numbers.slice(0, ARM_NUMBERS);
  const [x = 0, y = 0, turn = 0, size = 1] = numbers.subarray(ARM_NUMBERS);

  const { move, out, back } = spoon.deeper;
  const reach =
    (Math.min(servings, eaten) / servings) * (1 - smoothstep(out[0], out[1], now) + smoothstep(back[0], back[1], now));
  // The hand goes down with the spoon: its last two joints, which hold it.
  for (const joint of [2, 3]) {
    const at = joint * 6;
    arm[at] = (arm[at] ?? 0) + move[0] * reach;
    arm[at + 1] = (arm[at + 1] ?? 0) + move[1] * reach;
  }
  const lean = turn - spoon.slide.angle;
  const held: CarriedPose = {
    x: x - spoon.slide.distance * Math.cos(lean) + move[0] * reach,
    y: y - spoon.slide.distance * Math.sin(lean) + move[1] * reach,
    turn: turn + spoon.deeper.turn * reach,
    size,
  };
  const across = (spoon.bowl[0] - spoon.grip[0]) * size;
  const down = (spoon.bowl[1] - spoon.grip[1]) * size;
  const cos = Math.cos(held.turn);
  const sin = Math.sin(held.turn);
  const nod = during(head.times, now);
  return {
    arm,
    spoon: held,
    scoop: {
      x: held.x + cos * across - sin * down,
      y: held.y + sin * across + cos * down,
      turn: held.turn,
      size: 1,
    },
    head: [head.move[0] * nod, head.move[1] * nod, head.move[2] * nod],
    mouthOpen: during(story.mouth.times, now),
    spoonLoaded: during(spoon.loaded, now),
    armPictures: armPictures(story, now),
  };
}
