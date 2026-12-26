import { describe, expect, test } from "bun:test";

import { gelatoStory } from "@bradenm/portrait-dots/gelato-story";

import { createPortraitMeal, type PortraitMeal } from "./portrait-meal";

const FRAME = 1 / 60;

function run(meal: PortraitMeal, seconds: number, pixelsPerFrame = 0) {
  let moment = meal.step(0);
  for (let frame = 0; frame < seconds * 60; frame += 1) {
    meal.travel(pixelsPerFrame);
    moment = meal.step(FRAME);
  }
  return moment;
}

/** Moves the pointer until the cup is empty, and says how sad that is once it has sunk in. */
function eatEverything(meal: PortraitMeal) {
  for (let frame = 0; frame < 20_000; frame += 1) {
    meal.travel(20);
    if (meal.step(FRAME).spoonGone > 0) return run(meal, 3);
  }
  throw new Error("The cup never emptied");
}

describe("the portrait's meal", () => {
  test("nothing is eaten until the pointer moves", () => {
    const meal = createPortraitMeal(gelatoStory);
    expect(run(meal, 5)).toEqual({ time: gelatoStory.start, eaten: 0, spoonGone: 0, sad: 0 });
    expect(meal.isMoving()).toBe(false);
  });

  test.each([30, 60, 120])("the same travel moves the arm as far at %d frames a second", (rate) => {
    const meal = createPortraitMeal(gelatoStory);
    let moment = meal.step(0);
    for (let frame = 0; frame < rate; frame += 1) {
      meal.travel(357 / rate);
      moment = meal.step(1 / rate);
    }
    for (let frame = 0; frame < rate; frame += 1) moment = meal.step(1 / rate);
    expect(moment.time).toBeCloseTo(gelatoStory.start + 1, 5);
    expect(meal.isMoving()).toBe(false);
  });

  test("a burst of travel, or a wrong number, leaves no long coast", () => {
    const meal = createPortraitMeal(gelatoStory);
    for (const pixels of [50_000, Number.NaN, Number.POSITIVE_INFINITY, -5]) meal.travel(pixels);
    expect(run(meal, 1).time - gelatoStory.start).toBeLessThan(0.13);
  });

  test("the cup empties scoop by scoop, then the spoon goes and they mind", () => {
    const meal = createPortraitMeal(gelatoStory);
    let last = 0;
    for (let frame = 0; frame < 20_000 && last < gelatoStory.servings; frame += 1) {
      meal.travel(20);
      const { eaten } = meal.step(FRAME);
      expect(eaten).toBeGreaterThanOrEqual(last);
      last = eaten;
    }
    expect(last).toBe(gelatoStory.servings);
    const { sad, spoonGone } = eatEverything(meal);
    expect({ sad, spoonGone }).toEqual({ sad: 1, spoonGone: 1 });
  });

  test("the cup fills again by itself", () => {
    const meal = createPortraitMeal(gelatoStory);
    eatEverything(meal);
    const moment = run(meal, 6);
    expect(moment.eaten).toBeCloseTo(0);
    expect(moment.sad).toBe(0);
    expect(moment.spoonGone).toBe(0);
    expect(meal.isMoving()).toBe(false);
  });

  test("starting again brings back the first pose and a full cup, whatever was going on", () => {
    const meal = createPortraitMeal(gelatoStory);
    eatEverything(meal);
    meal.startAgain();
    expect(run(meal, 2)).toEqual({ time: gelatoStory.start, eaten: 0, spoonGone: 0, sad: 0 });
  });
});
