import { describe, expect, test } from "bun:test";

import { createWheelMomentum } from "./wheel-momentum";

function play(momentum: ReturnType<typeof createWheelMomentum>, start: number, events: [gap: number, delta: number][]) {
  let time = start;
  const coasting = events.map(([gap, delta]) => {
    time += gap;
    return momentum.observe(delta, time).coasting;
  });

  return { coasting, time };
}

function flick(speed: number, decay: number, gap = 16): [number, number][] {
  const events: [number, number][] = [];
  for (let delta = speed; delta >= 1; delta *= decay) events.push([gap, Math.round(delta)]);

  return events;
}

const steady = (count: number, delta: number, gap = 16) =>
  Array.from({ length: count }, (): [number, number] => [gap, delta]);

describe("wheel momentum", () => {
  for (const { name, decay, gap } of [
    { name: "60Hz", decay: 0.95, gap: 16 },
    { name: "a slow 60Hz decay", decay: 0.97, gap: 16 },
    { name: "120Hz", decay: 0.98, gap: 8 },
  ]) {
    test(`recognises a flick at ${name} within 200ms and never takes it back`, () => {
      const { coasting } = play(createWheelMomentum(), 0, [...flick(90, decay, gap), [50, 1], [90, 1], [110, 1]]);
      const first = coasting.indexOf(true);

      expect(first).toBeGreaterThan(0);
      expect(first * gap).toBeLessThanOrEqual(200);
      expect(coasting.slice(first)).not.toContain(false);
    });
  }

  test("keeps following a steady drag, even when busy frames merge its events", () => {
    expect(play(createWheelMomentum(), 0, steady(60, 8)).coasting).not.toContain(true);
    const merged = Array.from({ length: 40 }, (_, index): [number, number] => (index % 3 ? [16, 8] : [32, 16]));
    expect(play(createWheelMomentum(), 0, merged).coasting).not.toContain(true);
  });

  test("treats every notch of a mouse wheel as deliberate", () => {
    expect(play(createWheelMomentum(), 0, steady(12, 120, 70)).coasting).not.toContain(true);
  });

  test("hands control back for a fresh push, a reversal, or a new gesture", () => {
    for (const next of [steady(4, 60), steady(1, -4), steady(1, 4, 400)]) {
      const momentum = createWheelMomentum();
      const { coasting, time } = play(momentum, 0, flick(90, 0.95).slice(0, 40));
      expect(coasting.at(-1)).toBe(true);
      expect(play(momentum, time, next).coasting.at(-1)).toBe(false);
    }
  });
});
