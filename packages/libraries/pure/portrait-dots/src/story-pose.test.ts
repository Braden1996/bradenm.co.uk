import { expect, test } from "bun:test";

import { gelatoStory } from "./gelato-story";
import { ARM_NUMBERS, poseAt } from "./story-pose";
import { MOTION_FIELDS } from "./story-sheet";

const motion = Int16Array.from({ length: MOTION_FIELDS * 24 }, (_, index) => {
  const key = Math.floor(index / MOTION_FIELDS);
  return Math.round(Math.sin((key / 24) * Math.PI * 2) * 640);
});

test("one trip runs into the next without a jump", () => {
  const before = poseAt(gelatoStory, motion, gelatoStory.length - 0.0001, 0);
  const after = poseAt(gelatoStory, motion, gelatoStory.length + 0.0001, 0);
  for (let number = 0; number < ARM_NUMBERS; number += 1) {
    expect(Math.abs((before.arm[number] ?? 0) - (after.arm[number] ?? 0))).toBeLessThan(0.05);
  }
  expect(Math.abs(before.spoon.x - after.spoon.x)).toBeLessThan(0.05);
});

test("the mouth opens for the spoon, and the spoon is loaded only on the way there", () => {
  const { mouth, spoon } = gelatoStory;
  const reaching = poseAt(gelatoStory, motion, spoon.loaded[1] + 0.5, 0);
  expect(reaching.spoonLoaded).toBe(1);
  expect(reaching.mouthOpen).toBe(0);
  const eating = poseAt(gelatoStory, motion, mouth.times[1] + 0.5, 0);
  expect(eating.mouthOpen).toBe(1);
  expect(eating.spoonLoaded).toBe(0);
});

test("the spoon reaches further down as the cup empties", () => {
  const full = poseAt(gelatoStory, motion, 0, 0);
  const nearlyEmpty = poseAt(gelatoStory, motion, 0, gelatoStory.servings);
  expect(nearlyEmpty.spoon.y).toBeGreaterThan(full.spoon.y + 20);
});
