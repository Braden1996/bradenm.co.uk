import { describe, expect, test } from "bun:test";

import { coversUnder, createSlots, stepSpring } from "./glass-scene";

describe("coversUnder", () => {
  const cover = { source: "a", x: 20, y: 900, width: 100, height: 150 };
  const glass = { x: 30, y: 700, width: 340, height: 52 };

  test("follows the scroll without the covers being measured again", () => {
    expect(coversUnder([cover], glass, 0, 20)).toEqual([]);
    expect(coversUnder([cover], glass, 200, 20)).toEqual([cover]);
    expect(coversUnder([cover], glass, 400, 20)).toEqual([]);
  });

  test("sees as far round the glass as it bends", () => {
    expect(coversUnder([cover], glass, 130, 0)).toEqual([]);
    expect(coversUnder([cover], glass, 130, 20)).toEqual([cover]);
  });
});

describe("createSlots", () => {
  test("gives the slot unseen for longest to a new cover", () => {
    const slots = createSlots<string>(2);
    expect(slots.claim("a")).toBe(0);
    expect(slots.claim("b")).toBe(1);
    expect(slots.find("a")).toBe(0);
    expect(slots.claim("c")).toBe(1);
    expect(slots.find("b")).toBeUndefined();
    expect(slots.claim("a")).toBe(0);
  });
});

describe("stepSpring", () => {
  test("passes its mark a little, then rests on it exactly, whatever the frame rate", () => {
    for (const seconds of [1 / 120, 1 / 60, 1]) {
      let spring = { value: 0, velocity: 0 };
      let furthest = 0;
      for (let step = 0; step < 400; step += 1) {
        spring = stepSpring(spring, 1, seconds);
        furthest = Math.max(furthest, spring.value);
      }
      expect(spring).toEqual({ value: 1, velocity: 0 });
      expect(furthest).toBeGreaterThan(1);
      expect(furthest).toBeLessThan(1.2);
    }
  });
});
