import { heldScale } from "./atlas-hold";
import type { AtlasBook } from "./atlas-layout";
import { SHELF, SHELF_SLOT, shelfStance } from "./atlas-shelf";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a slot's picture lies, shadow and all. */
export function printInSlot(slot: Box): Box {
  const { side, bottom } = SHELF.bleed;
  const width = slot.width / (SHELF_SLOT / SHELF.pixels.width);
  const height = (width * SHELF.pixels.height) / SHELF.pixels.width;
  return { x: slot.x - side * slot.width, y: slot.y + slot.height + bottom * slot.width - height, width, height };
}

/** Where the same picture has to lie for its book to cover a live one held in this space. */
export function printInHand(profile: AtlasBook["profile"], space: Box): Box {
  const stance = shelfStance(profile, SHELF_SLOT);
  const scale = heldScale(profile, space) / stance.scale;
  const { width, height } = SHELF.pixels;
  const middle = {
    x: SHELF.bleed.side * SHELF_SLOT + stance.x,
    y: height - SHELF.bleed.bottom * SHELF_SLOT - stance.rise,
  };
  return {
    x: space.x + space.width / 2 - middle.x * scale,
    y: space.y + space.height / 2 - middle.y * scale,
    width: width * scale,
    height: height * scale,
  };
}
