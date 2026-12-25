import { describe, expect, test } from "bun:test";

import { AtlasRaise, raisedBounds } from "./atlas-raise";

const settle = (raise: AtlasRaise) => {
  let frames = 0;
  while (raise.step(16) && frames < 400) frames += 1;
  return frames;
};

describe("raising a book", () => {
  test("lifts and straightens it, then comes to rest", () => {
    const raise = new AtlasRaise();
    raise.choose("Dune");
    expect(raise.pose("Dune", 0.2, 20)).toEqual({ lift: 0, scale: 1, rotation: 0.2 });
    expect(settle(raise)).toBeLessThan(60);
    const pose = raise.pose("Dune", 0.2, 20);
    expect(pose?.lift).toBeGreaterThan(0.3);
    expect(pose?.rotation).toBeCloseTo(0, 5);
    expect(raise.pose("Emma", 0.2, 20)).toBeNull();
  });

  test("rises no further on screen when seen close up", () => {
    const raise = new AtlasRaise();
    raise.choose("Dune");
    settle(raise);
    const rise = (unit: number) => (raise.pose("Dune", 0, unit)?.lift ?? 0) * unit;
    expect(rise(20)).toBeGreaterThan(rise(10));
    expect(rise(200)).toBeCloseTo(rise(80), 5);
  });

  test("puts it down without sinking into the table", () => {
    const raise = new AtlasRaise();
    raise.choose("Dune");
    settle(raise);
    raise.choose(null);
    for (let frame = 0; frame < 100 && !raise.empty; frame += 1) {
      raise.step(16);
      expect(raise.pose("Dune", 0, 20)?.lift ?? 0).toBeGreaterThanOrEqual(0);
    }
    expect(raise.empty).toBe(true);
  });

  test("keeps only the book pointed at solid", () => {
    const raise = new AtlasRaise();
    raise.choose("Dune");
    settle(raise);
    raise.choose("Emma");
    raise.step(60);
    const [dune, emma] = raise.books;
    expect(dune?.id).toBe("Dune");
    expect(dune?.solid).toBeLessThan(1);
    expect(emma).toEqual({ id: "Emma", solid: 1 });
    // Going back picks the same book up from where it had got to.
    raise.choose("Dune");
    expect(raise.frontId).toBe("Dune");
    expect(raise.pose("Dune", 0, 20)?.lift).toBeGreaterThan(0);
    settle(raise);
    expect(raise.books).toEqual([{ id: "Dune", solid: 1 }]);
  });

  test("is seen above its footprint and centred on it", () => {
    const bounds = raisedBounds({ x: 100, y: 100 }, { width: 2, height: 3, depth: 0.4 }, 20);
    expect(bounds.x + bounds.width / 2).toBeCloseTo(100, 6);
    expect(bounds.y + bounds.height / 2).toBeLessThan(100);
    expect(bounds.width).toBeGreaterThan(40);
  });
});
