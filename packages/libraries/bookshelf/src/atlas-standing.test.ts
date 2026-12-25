import { describe, expect, test } from "bun:test";

import { heldScale } from "./atlas-hold";
import { SHELF, SHELF_SLOT, shelfStance } from "./atlas-shelf";
import { printInHand, printInSlot } from "./atlas-standing";

const profile = {
  width: 3,
  height: 4.6,
  depth: 0.5,
  rotation: 0.1,
  offsetX: 0,
  offsetZ: 0,
  hardback: true,
  coated: true,
  seed: 1,
};

describe("a book's shelf picture", () => {
  test("stands on the foot of its slot, with the same bleed on both sides", () => {
    const slot = { x: 40, y: 200, width: 100, height: 150 };
    const print = printInSlot(slot);
    expect(print.width).toBeCloseTo(116);
    expect(print.width / print.height).toBeCloseTo(SHELF.pixels.width / SHELF.pixels.height);
    expect(slot.x - print.x).toBeCloseTo(8);
    expect(print.x + print.width - (slot.x + slot.width)).toBeCloseTo(8);
    expect(print.y + print.height - (slot.y + slot.height)).toBeCloseTo(11);
  });

  test("covers a held book exactly: the same size, about the same middle", () => {
    const space = { x: 30, y: 60, width: 312, height: 380 };
    const print = printInHand(profile, space);
    const scale = print.width / SHELF.pixels.width;
    const stance = shelfStance(profile, SHELF_SLOT);
    expect(stance.scale * scale).toBeCloseTo(heldScale(profile, space));
    expect(print.x + (SHELF.bleed.side * SHELF_SLOT + stance.x) * scale).toBeCloseTo(space.x + space.width / 2);
    const middle = SHELF.pixels.height - SHELF.bleed.bottom * SHELF_SLOT - stance.rise;
    expect(print.y + middle * scale).toBeCloseTo(space.y + space.height / 2);
  });
});
